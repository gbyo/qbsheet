use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use qbtcp_server::{
    AssignedAssignment, AssignmentMeta, AssignmentState, MemoryState, PresenceRecord,
    ProgressRecord, QbtcpConfig, QbtcpError, QbtcpServer, QbtcpState, ResultDisposition,
    ResultSubmission, RoomInfo, RosterAmendment, RosterAmendmentRequest,
    RuntimeCredentialPersistence, RuntimeCredentialSnapshot, SessionEvent, StateError,
    TournamentInfo,
};
use rand::rngs::OsRng;
use rand::RngCore;
use serde::Serialize;
use serde_json::{json, Map, Value};
use thiserror::Error;

use crate::sleep::{
    PlatformSleepLauncher, QbtcpSleepGuard, SleepLauncher, SleepPreventionStatus, SLEEP_WARNING,
};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
use tokio::net::TcpListener;

pub const DEFAULT_QBTCP_PORT: u16 = 8787;
const SCORE_SHEET_URL: &str = "https://qbsheet.com/";
const DUPLICATE_ASSIGNMENT_REASON: &str = "duplicate-room-assignment";
const DUPLICATE_ASSIGNMENT_MESSAGE: &str =
    "This room has multiple unresolved assignments. Resolve the duplicate assignments in Director before pairing.";
const UNRESOLVED_RESULT_REASON: &str = "unresolved-result";
const UNRESOLVED_RESULT_MESSAGE: &str =
    "This room has a submitted result awaiting Director review. Resolve it before pairing another game.";
const RETIRED_PACKET_REASON: &str = "retired-packet";
const RETIRED_PACKET_MESSAGE: &str =
    "This game's packet is retired. Restore it or assign a replacement in Director before pairing this room.";
const QBTCP_CREDENTIAL_SERVICE: &str = "com.qbsheet.director.qbtcp";
const QBTCP_CREDENTIAL_ACCOUNT: &str = "runtime-vault-key-v1";
const QBTCP_CIPHERTEXT_VERSION: u8 = 1;

const ALLOWED_SCORE_SHEET_ORIGINS: &[&str] = &[
    "https://qbsheet.com",
    "https://www.qbsheet.com",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
];

#[derive(Debug, Error)]
pub enum ServerError {
    #[error("QBTCP server is already running")]
    AlreadyRunning,
    #[error("could not bind the QBTCP listener: {0}")]
    Bind(#[source] std::io::Error),
    #[error("could not configure the QBTCP server: {0}")]
    Config(#[source] qbtcp_server::ConfigError),
    #[error("could not create a QBTCP pairing invitation: {0}")]
    Pairing(String),
    #[error("QBTCP server state is unavailable")]
    Unavailable,
    #[error("QBTCP server is not running")]
    NotRunning,
    #[error("could not advertise QBTCP on {0}: enter a non-loopback IPv4 address reachable by scorekeeper devices")]
    AdvertisedAddress(String),
    #[error("QBTCP operation failed: {0}")]
    Operation(String),
    #[error("the QBTCP credential store is unavailable: {0}")]
    CredentialStore(String),
    #[error("the saved QBTCP credential vault is invalid or cannot be decrypted")]
    InvalidCredentialVault,
}

trait QbtcpKeyStore: Send + Sync {
    fn key(&self) -> Result<[u8; 32], ServerError>;
}

#[derive(Default)]
struct KeychainQbtcpKeyStore;

impl QbtcpKeyStore for KeychainQbtcpKeyStore {
    fn key(&self) -> Result<[u8; 32], ServerError> {
        let entry = keyring::Entry::new(QBTCP_CREDENTIAL_SERVICE, QBTCP_CREDENTIAL_ACCOUNT)
            .map_err(|error| ServerError::CredentialStore(error.to_string()))?;
        let encoded = match entry.get_password() {
            Ok(value) => value,
            Err(keyring::Error::NoEntry) => {
                let mut key = [0_u8; 32];
                OsRng.fill_bytes(&mut key);
                let encoded = BASE64.encode(key);
                entry
                    .set_password(&encoded)
                    .map_err(|error| ServerError::CredentialStore(error.to_string()))?;
                encoded
            }
            Err(error) => return Err(ServerError::CredentialStore(error.to_string())),
        };
        let decoded = BASE64
            .decode(encoded)
            .map_err(|_| ServerError::InvalidCredentialVault)?;
        decoded
            .try_into()
            .map_err(|_| ServerError::InvalidCredentialVault)
    }
}

struct EncryptedQbtcpCredentialPersistence {
    store: Arc<crate::store::DirectorStore>,
    tournament_id: String,
    key: [u8; 32],
}

impl EncryptedQbtcpCredentialPersistence {
    fn load(&self) -> Result<Option<RuntimeCredentialSnapshot>, ServerError> {
        self.store
            .load_qbtcp_credentials(&self.tournament_id)
            .map_err(|error| ServerError::CredentialStore(error.to_string()))?
            .map(|ciphertext| {
                decrypt_credential_snapshot(&self.key, &self.tournament_id, &ciphertext)
            })
            .transpose()
    }
}

impl RuntimeCredentialPersistence for EncryptedQbtcpCredentialPersistence {
    fn persist(&self, snapshot: &RuntimeCredentialSnapshot) -> Result<(), String> {
        let ciphertext = encrypt_credential_snapshot(&self.key, &self.tournament_id, snapshot)
            .map_err(|error| error.to_string())?;
        self.store
            .save_qbtcp_credentials(&self.tournament_id, &ciphertext)
            .map_err(|error| error.to_string())
    }
}

fn encrypt_credential_snapshot(
    key: &[u8; 32],
    tournament_id: &str,
    snapshot: &RuntimeCredentialSnapshot,
) -> Result<Vec<u8>, ServerError> {
    let plaintext = serde_json::to_vec(snapshot)
        .map_err(|error| ServerError::CredentialStore(error.to_string()))?;
    let cipher = ChaCha20Poly1305::new(key.into());
    let mut nonce_bytes = [0_u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let encrypted = cipher
        .encrypt(
            Nonce::from_slice(&nonce_bytes),
            Payload {
                msg: &plaintext,
                aad: tournament_id.as_bytes(),
            },
        )
        .map_err(|_| ServerError::InvalidCredentialVault)?;
    let mut output = Vec::with_capacity(1 + nonce_bytes.len() + encrypted.len());
    output.push(QBTCP_CIPHERTEXT_VERSION);
    output.extend_from_slice(&nonce_bytes);
    output.extend_from_slice(&encrypted);
    Ok(output)
}

fn decrypt_credential_snapshot(
    key: &[u8; 32],
    tournament_id: &str,
    ciphertext: &[u8],
) -> Result<RuntimeCredentialSnapshot, ServerError> {
    if ciphertext.len() <= 13 || ciphertext[0] != QBTCP_CIPHERTEXT_VERSION {
        return Err(ServerError::InvalidCredentialVault);
    }
    let cipher = ChaCha20Poly1305::new(key.into());
    let plaintext = cipher
        .decrypt(
            Nonce::from_slice(&ciphertext[1..13]),
            Payload {
                msg: &ciphertext[13..],
                aad: tournament_id.as_bytes(),
            },
        )
        .map_err(|_| ServerError::InvalidCredentialVault)?;
    serde_json::from_slice(&plaintext).map_err(|_| ServerError::InvalidCredentialVault)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomPairingInvitation {
    pub room_id: String,
    pub room_name: String,
    pub pairing_code: String,
    pub pairing_url: Option<String>,
    pub issued_at: String,
    pub expires_at: String,
    pub expires_in_seconds: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdvertisedAddressCandidate {
    pub interface_name: String,
    pub address: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    pub running: bool,
    /// The listener remains broad; this is only the endpoint embedded in new pairing links.
    pub address: Option<String>,
    pub bind_address: Option<String>,
    pub port: Option<u16>,
    pub address_candidates: Vec<AdvertisedAddressCandidate>,
    pub address_selection_required: bool,
    pub advertised_address_source: Option<String>,
    pub expired_pairing_room_ids: Vec<String>,
    pub protocol: Option<String>,
    pub paired_rooms: usize,
    pub pairing_invitations: Vec<RoomPairingInvitation>,
    /// Backward-compatible fields. They are populated only when exactly one room has an
    /// invitation; a multi-room server never exposes an ambiguous global code or URL.
    pub pairing_code: Option<String>,
    pub pairing_url: Option<String>,
    pub message: Option<String>,
    /// Host sleep-prevention state while QBTCP is serving (#745).
    pub sleep_prevention: SleepPreventionStatus,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerResultSnapshot {
    pub id: String,
    pub session_id: String,
    pub tournament_id: Option<String>,
    pub match_id: Option<String>,
    pub scheduled_game_id: Option<String>,
    pub fingerprint: String,
    pub review_required: bool,
    pub warnings: Vec<String>,
    pub conflict_with: Option<String>,
    /// The session-bound definition the submission was checked against (#670).
    pub expected_definition_revision: Option<u64>,
    pub expected_definition_digest: Option<String>,
    /// The identity the room actually scored under.
    pub submitted_definition_revision: Option<u64>,
    pub submitted_definition_digest: Option<String>,
    pub qbj: Option<Value>,
    /// The exact request body, retained separately from the parsed QBJ for audit/reconciliation.
    pub raw_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProgressSnapshot {
    pub session_id: String,
    pub room_id: String,
    pub sequence: u64,
    pub match_state: Value,
    pub received_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerPresenceSnapshot {
    pub room_id: String,
    pub room_name: String,
    pub device_id: String,
    pub operator_name: Option<String>,
    pub update: qbtcp_server::PresenceUpdate,
    pub observed_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSessionSnapshot {
    pub session_id: String,
    pub room_id: String,
    pub match_id: Option<String>,
    pub device_id: Option<String>,
    pub operator_name: Option<String>,
    pub status: qbtcp_server::SessionStatus,
    pub resumable: bool,
    pub result_received: bool,
    pub progress_sequence: Option<u64>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerRosterAmendmentSnapshot {
    pub session_id: String,
    pub amendment: RosterAmendment,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSnapshot {
    pub tournament_id: Option<String>,
    pub results: Vec<ServerResultSnapshot>,
    pub progress: Vec<ServerProgressSnapshot>,
    pub presence: Vec<ServerPresenceSnapshot>,
    pub sessions: Vec<ServerSessionSnapshot>,
    pub help: Vec<qbtcp_server::HelpRequest>,
    pub roster_amendments: Vec<ServerRosterAmendmentSnapshot>,
}

#[derive(Default)]
struct ServerRuntimeState {
    status: ServerStatus,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
    server: Option<Arc<QbtcpServer>>,
    state: Option<Arc<DirectorQbtcpState>>,
    running: Option<Arc<AtomicBool>>,
}

/// Owns the native listener and protocol runtime for the Director process.
///
/// The server is deliberately kept separate from the Tauri command layer. Commands only expose
/// lifecycle/status operations; QBTCP request authentication and protocol handling remain in the
/// shared `qbtcp-server` crate.
pub struct ServerRuntime {
    inner: Mutex<ServerRuntimeState>,
    key_store: Arc<dyn QbtcpKeyStore>,
    sleep_launcher: Arc<dyn SleepLauncher>,
}

impl Default for ServerRuntime {
    fn default() -> Self {
        Self {
            inner: Mutex::new(ServerRuntimeState::default()),
            key_store: Arc::new(KeychainQbtcpKeyStore),
            sleep_launcher: Arc::new(PlatformSleepLauncher),
        }
    }
}

impl ServerRuntime {
    #[cfg(test)]
    pub(crate) fn with_key(key: [u8; 32]) -> Self {
        struct FixedKeyStore([u8; 32]);
        impl QbtcpKeyStore for FixedKeyStore {
            fn key(&self) -> Result<[u8; 32], ServerError> {
                Ok(self.0)
            }
        }
        Self {
            inner: Mutex::new(ServerRuntimeState::default()),
            key_store: Arc::new(FixedKeyStore(key)),
            sleep_launcher: Arc::new(PlatformSleepLauncher),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_sleep_launcher(launcher: Arc<dyn SleepLauncher>) -> Self {
        Self {
            inner: Mutex::new(ServerRuntimeState::default()),
            key_store: Arc::new(KeychainQbtcpKeyStore),
            sleep_launcher: launcher,
        }
    }

    pub fn status(&self) -> ServerStatus {
        let server = self
            .inner
            .lock()
            .ok()
            .and_then(|inner| inner.server.clone());
        if let Some(server) = server {
            server.refresh();
        }
        let Ok(mut inner) = self.inner.lock() else {
            return ServerStatus {
                message: Some("QBTCP server status is unavailable.".to_owned()),
                ..ServerStatus::default()
            };
        };
        let mut status = inner.status.clone();
        if let Some(running) = inner.running.as_ref() {
            status.running = running.load(Ordering::Acquire);
        }
        // An aborted or panicked serve task never runs its own shutdown
        // epilogue, so the running flag can stay set after the listener is
        // gone. A finished task means the server is not serving (#745).
        if status.running
            && inner
                .task
                .as_ref()
                .is_some_and(|task| task.inner().is_finished())
        {
            if let Some(running) = inner.running.as_ref() {
                running.store(false, Ordering::Release);
            }
            status.running = false;
        }
        // The serve task owns the sleep guard, so an unexpected task exit
        // releases the OS assertion when the guard drops. Reconcile the
        // stored flag here so a dead server never reports protection (#745).
        if !status.running && status.sleep_prevention.active {
            status.sleep_prevention.active = false;
            inner.status.sleep_prevention.active = false;
        }
        if let Some(state) = inner.state.as_ref() {
            status.paired_rooms = state.paired_room_count();
            let enabled_room_ids = state.enabled_room_ids();
            status
                .pairing_invitations
                .retain(|invitation| enabled_room_ids.contains(&invitation.room_id));
        }
        refresh_automatic_address(&mut status);
        prune_expired_invitations(&mut status);
        let (pairing_code, pairing_url) = legacy_pairing_fields(&status.pairing_invitations);
        status.pairing_code = pairing_code;
        status.pairing_url = pairing_url;
        status
    }

    pub async fn start_with_store(
        &self,
        document: Option<Value>,
        store: Arc<crate::store::DirectorStore>,
    ) -> Result<ServerStatus, ServerError> {
        self.start_with_store_on_port(document, store, DEFAULT_QBTCP_PORT)
            .await
    }

    pub(crate) async fn start_with_store_on_port(
        &self,
        document: Option<Value>,
        store: Arc<crate::store::DirectorStore>,
        requested_port: u16,
    ) -> Result<ServerStatus, ServerError> {
        self.start_on_port_with_store(document, requested_port, Some(store))
            .await
    }

    #[cfg(test)]
    pub(crate) async fn start_on_port(
        &self,
        document: Option<Value>,
        requested_port: u16,
    ) -> Result<ServerStatus, ServerError> {
        self.start_on_port_with_store(document, requested_port, None)
            .await
    }

    async fn start_on_port_with_store(
        &self,
        document: Option<Value>,
        requested_port: u16,
        store: Option<Arc<crate::store::DirectorStore>>,
    ) -> Result<ServerStatus, ServerError> {
        if self.status().running {
            let mut status = self.status();
            status.message = Some("QBTCP server is already running.".to_owned());
            return Ok(status);
        }

        let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, requested_port))
            .await
            .map_err(ServerError::Bind)?;
        let port = listener.local_addr().map_err(ServerError::Bind)?.port();
        let persistent_store = store.clone();
        let state = Arc::new(match store {
            Some(store) => DirectorQbtcpState::from_document_with_store(document.as_ref(), store),
            None => DirectorQbtcpState::from_document(document.as_ref()),
        });
        let config = QbtcpConfig {
            name: state.tournament_name(),
            allowed_origins: ALLOWED_SCORE_SHEET_ORIGINS
                .iter()
                .map(|origin| (*origin).to_owned())
                .collect(),
            ..QbtcpConfig::default()
        };
        let server = Arc::new(if let Some(store) = persistent_store {
            let key = self.key_store.key()?;
            let tournament_id = state.tournament().map_err(|_| ServerError::Unavailable)?.id;
            let persistence = Arc::new(EncryptedQbtcpCredentialPersistence {
                store,
                tournament_id,
                key,
            });
            let snapshot = persistence.load()?;
            let persistence_boundary: Arc<dyn RuntimeCredentialPersistence> = persistence.clone();
            let server = QbtcpServer::new_with_credentials(
                Arc::clone(&state),
                config,
                snapshot,
                persistence_boundary,
            )
            .map_err(ServerError::Config)?;
            persistence
                .persist(
                    &server
                        .credential_snapshot()
                        .map_err(|error| ServerError::Operation(format!("{error:?}")))?,
                )
                .map_err(ServerError::CredentialStore)?;
            server
        } else {
            QbtcpServer::new(Arc::clone(&state), config).map_err(ServerError::Config)?
        });

        let address_candidates = detect_lan_candidates();
        let address = select_candidate_address(&address_candidates);
        let address_selection_required = address.is_none() && address_candidates.len() > 1;
        let pairing_invitations = state
            .enabled_rooms()
            .into_iter()
            .map(|room| {
                server
                    .issue_pairing(&room.id)
                    .map(|invitation| pairing_invitation(address.as_deref(), port, invitation))
            })
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| ServerError::Pairing(format!("{error:?}")))?;
        let (pairing_code, pairing_url) = legacy_pairing_fields(&pairing_invitations);

        let running = Arc::new(AtomicBool::new(true));
        let task_running = Arc::clone(&running);
        let task_server = Arc::clone(&server);
        // The serve task owns the sleep guard: normal stop, task abort, and
        // unexpected task exit all release the OS assertion when the guard
        // drops. Acquisition failure never blocks tournament service; it is
        // reported as an actionable warning in status instead (#745).
        let (sleep_guard, sleep_prevention) = match QbtcpSleepGuard::acquire(&*self.sleep_launcher)
        {
            Ok(guard) => (
                Some(guard),
                SleepPreventionStatus {
                    active: true,
                    warning: None,
                },
            ),
            Err(error) => (
                None,
                SleepPreventionStatus {
                    active: false,
                    warning: Some(format!("{SLEEP_WARNING} ({error})")),
                },
            ),
        };
        let task = tauri::async_runtime::spawn(async move {
            let _sleep_guard = sleep_guard;
            let _ = task_server.serve(listener).await;
            task_running.store(false, Ordering::Release);
        });

        let mut inner = self.inner.lock().map_err(|_| ServerError::Unavailable)?;
        if inner
            .running
            .as_ref()
            .is_some_and(|current| current.load(Ordering::Acquire))
        {
            task.abort();
            return Err(ServerError::AlreadyRunning);
        }

        inner.status = ServerStatus {
            running: true,
            address: address.clone(),
            bind_address: Some(format!("0.0.0.0:{port}")),
            port: Some(port),
            address_candidates,
            address_selection_required,
            advertised_address_source: address.as_ref().map(|_| "automatic".to_owned()),
            expired_pairing_room_ids: Vec::new(),
            protocol: Some("QBTCP v1".to_owned()),
            paired_rooms: state.paired_room_count(),
            pairing_invitations,
            pairing_code,
            pairing_url,
            message: Some(start_message(address_selection_required, address.is_some())),
            sleep_prevention,
        };
        inner.task = Some(task);
        inner.server = Some(server);
        inner.state = Some(state);
        inner.running = Some(running);
        Ok(inner.status.clone())
    }

    pub fn stop(&self) -> ServerStatus {
        let task = self.inner.lock().ok().and_then(|mut inner| {
            let task = inner.task.take();
            inner.server = None;
            inner.state = None;
            if let Some(running) = inner.running.take() {
                running.store(false, Ordering::Release);
            }
            inner.status = ServerStatus {
                message: Some("QBTCP server stopped.".to_owned()),
                ..ServerStatus::default()
            };
            task
        });
        if let Some(task) = task {
            task.abort();
        }
        self.status()
    }

    /// Deliberately revoke restart continuity for the active tournament. The caller stops the
    /// running listener first so no in-memory credential can remain authoritative after success.
    pub fn forget_persisted_credentials(
        &self,
        document: Option<&Value>,
        store: &crate::store::DirectorStore,
    ) -> Result<(), ServerError> {
        let tournament_id = tournament_from_document(document).id;
        store
            .forget_qbtcp_credentials(&tournament_id)
            .map_err(|error| ServerError::CredentialStore(error.to_string()))
    }

    pub fn refresh_state(&self, document: Option<&Value>) {
        let Some((server, state)) = self
            .inner
            .lock()
            .ok()
            .and_then(|inner| Some((inner.server.clone()?, inner.state.clone()?)))
        else {
            return;
        };
        state.refresh_from_document(document);
        server.refresh();
        if let Ok(mut inner) = self.inner.lock() {
            let enabled_room_ids = state.enabled_room_ids();
            inner
                .status
                .pairing_invitations
                .retain(|invitation| enabled_room_ids.contains(&invitation.room_id));
            refresh_automatic_address(&mut inner.status);
            prune_expired_invitations(&mut inner.status);
            let (pairing_code, pairing_url) =
                legacy_pairing_fields(&inner.status.pairing_invitations);
            inner.status.pairing_code = pairing_code;
            inner.status.pairing_url = pairing_url;
        }
    }

    pub fn issue_pairing(&self, room_id: &str) -> Result<RoomPairingInvitation, ServerError> {
        let (server, address, port) = {
            let inner = self.inner.lock().map_err(|_| ServerError::Unavailable)?;
            let server = inner.server.clone().ok_or(ServerError::NotRunning)?;
            let address = inner.status.address.clone();
            let port = inner.status.port.ok_or(ServerError::Unavailable)?;
            (server, address, port)
        };
        let invitation = server
            .issue_pairing(room_id)
            .map_err(|error| ServerError::Pairing(format!("{error:?}")))?;
        let invitation = pairing_invitation(address.as_deref(), port, invitation);
        let mut inner = self.inner.lock().map_err(|_| ServerError::Unavailable)?;
        inner
            .status
            .pairing_invitations
            .retain(|existing| existing.room_id != invitation.room_id);
        inner.status.pairing_invitations.push(invitation.clone());
        inner
            .status
            .expired_pairing_room_ids
            .retain(|room_id| room_id != &invitation.room_id);
        inner
            .status
            .pairing_invitations
            .sort_by(|left, right| left.room_id.cmp(&right.room_id));
        let (pairing_code, pairing_url) = legacy_pairing_fields(&inner.status.pairing_invitations);
        inner.status.pairing_code = pairing_code;
        inner.status.pairing_url = pairing_url;
        Ok(invitation)
    }

    /// Choose the endpoint embedded in pairing links. This is intentionally separate from the
    /// broad listener bind address: an operator can identify the scorer LAN even when the host has
    /// VPN, VM, or container interfaces that are not reachable by scorekeeper devices.
    pub fn set_advertised_address(&self, address: &str) -> Result<ServerStatus, ServerError> {
        let address = address.trim();
        let parsed = address
            .parse::<Ipv4Addr>()
            .map_err(|_| ServerError::AdvertisedAddress(address.to_owned()))?;
        if parsed.is_unspecified() || parsed.is_loopback() || parsed.is_multicast() {
            return Err(ServerError::AdvertisedAddress(address.to_owned()));
        }

        let mut inner = self.inner.lock().map_err(|_| ServerError::Unavailable)?;
        if !inner
            .running
            .as_ref()
            .is_some_and(|running| running.load(Ordering::Acquire))
        {
            return Err(ServerError::NotRunning);
        }
        let port = inner.status.port.ok_or(ServerError::Unavailable)?;
        inner.status.address = Some(address.to_owned());
        inner.status.advertised_address_source = Some("operator".to_owned());
        inner.status.address_selection_required = false;
        rebuild_pairing_urls(&mut inner.status, Some(address), port);
        inner.status.message = Some(format!("QBTCP pairing links will use {address}."));
        let (pairing_code, pairing_url) = legacy_pairing_fields(&inner.status.pairing_invitations);
        inner.status.pairing_code = pairing_code;
        inner.status.pairing_url = pairing_url;
        Ok(inner.status.clone())
    }

    pub fn snapshot(&self) -> Result<ServerSnapshot, ServerError> {
        let inner = self.inner.lock().map_err(|_| ServerError::Unavailable)?;
        inner
            .state
            .as_ref()
            .ok_or(ServerError::Unavailable)
            .and_then(|state| state.snapshot())
    }

    /// Revoke the native writer authority for sessions a Director is settling administratively.
    /// The retained result/event history is intentionally preserved, while late finals are marked
    /// late-after-abandon by the shared QBTCP core instead of being applied to a reused room.
    pub fn abandon_sessions(&self, session_ids: &[String]) -> Result<(), ServerError> {
        let server = self
            .inner
            .lock()
            .map_err(|_| ServerError::Unavailable)?
            .server
            .clone()
            .ok_or(ServerError::NotRunning)?;
        for session_id in session_ids {
            match server.abandon_session(session_id) {
                // Administrative cleanup is idempotent. A stale Director mirror must not keep
                // later, still-live sessions from losing their writer authority.
                Ok(()) | Err(QbtcpError::NotFound(_)) => {}
                Err(error) => return Err(ServerError::Operation(format!("{error:?}"))),
            }
        }
        Ok(())
    }

    /// Rooms among `room_ids` a scorer is connected to right now.
    ///
    /// A stopped server has no scorer to disconnect, so it reports nothing occupied rather than
    /// failing: the caller is asking whether a reassignment would strand someone, and it would not.
    pub fn rooms_with_live_scorers(
        &self,
        room_ids: &HashSet<String>,
    ) -> Result<Vec<String>, ServerError> {
        let state = self
            .inner
            .lock()
            .map_err(|_| ServerError::Unavailable)?
            .state
            .clone();
        match state {
            Some(state) => state.rooms_with_live_scorers(room_ids),
            None => Ok(Vec::new()),
        }
    }

    /// Resolve a room help request through the trusted Director host operation, not the room's
    /// authenticated cancel endpoint.
    pub fn resolve_help(&self, help_id: &str) -> Result<qbtcp_server::HelpRequest, ServerError> {
        let server = self
            .inner
            .lock()
            .map_err(|_| ServerError::Unavailable)?
            .server
            .clone()
            .ok_or(ServerError::NotRunning)?;
        server
            .resolve_help(help_id.trim())
            .map_err(|error| ServerError::Operation(format!("{error:?}")))
    }
}

impl Drop for ServerRuntime {
    fn drop(&mut self) {
        if let Ok(mut inner) = self.inner.lock() {
            if let Some(task) = inner.task.take() {
                task.abort();
            }
            if let Some(running) = inner.running.take() {
                running.store(false, Ordering::Release);
            }
        }
    }
}

/// A live QBTCP view over the document saved by the Director React application.
///
/// Protocol operations are delegated to the shared reference state implementation for its
/// authentication, conflict, recovery, and validation semantics. The document is refreshed when
/// React saves so room pairing never depends on a stale startup snapshot.
pub struct DirectorQbtcpState {
    memory: MemoryState,
    qbtcp_store: Option<Arc<crate::store::DirectorStore>>,
    tournament: RwLock<TournamentInfo>,
    room_states: Mutex<HashMap<String, bool>>,
    assignment_keys: Mutex<HashMap<String, String>>,
    session_rooms: Mutex<HashMap<String, String>>,
    paired_rooms: Mutex<HashSet<String>>,
    progress: Mutex<HashMap<String, ProgressRecord>>,
    presence: Mutex<HashMap<(String, String), PresenceRecord>>,
    session_snapshots: Mutex<HashMap<String, ServerSessionSnapshot>>,
}

struct ProjectedAssignment {
    key: String,
    state: AssignmentState,
}

impl DirectorQbtcpState {
    pub fn from_document(document: Option<&Value>) -> Self {
        Self::from_document_inner(document, None)
    }

    pub fn from_document_with_store(
        document: Option<&Value>,
        store: Arc<crate::store::DirectorStore>,
    ) -> Self {
        Self::from_document_inner(document, Some(store))
    }

    fn from_document_inner(
        document: Option<&Value>,
        qbtcp_store: Option<Arc<crate::store::DirectorStore>>,
    ) -> Self {
        let tournament = tournament_from_document(document);
        let rooms = rooms_from_document(document);
        let assignments = assignments_from_document(document);
        let room_states = rooms
            .iter()
            .map(|room| (room.id.clone(), room.enabled))
            .collect();
        let assignment_keys = assignments
            .iter()
            .map(|(room_id, assignment)| (room_id.clone(), assignment.key.clone()))
            .collect();
        let memory = MemoryState::new(tournament.clone(), rooms);
        for (room_id, assignment) in assignments {
            memory.set_assignment(room_id, assignment.state);
        }
        let state = Self {
            memory,
            qbtcp_store,
            tournament: RwLock::new(tournament),
            room_states: Mutex::new(room_states),
            assignment_keys: Mutex::new(assignment_keys),
            session_rooms: Mutex::new(HashMap::new()),
            paired_rooms: Mutex::new(HashSet::new()),
            progress: Mutex::new(HashMap::new()),
            presence: Mutex::new(HashMap::new()),
            session_snapshots: Mutex::new(HashMap::new()),
        };
        state.restore_qbtcp_results();
        state
    }

    fn restore_qbtcp_results(&self) {
        let Some(store) = self.qbtcp_store.as_ref() else {
            return;
        };
        let tournament_id = self
            .tournament
            .read()
            .map(|tournament| tournament.id.clone())
            .unwrap_or_else(|_| "director".to_owned());
        let results = match store.load_qbtcp_results(&tournament_id) {
            Ok(results) => results,
            Err(error) => {
                eprintln!("QBTCP retained results could not be restored: {error}");
                return;
            }
        };
        for result in results {
            let session_id = result.session_id.clone();
            self.memory
                .restore_result(qbtcp_server::MemoryRetainedResult {
                    id: result.id.clone(),
                    session_id: session_id.clone(),
                    tournament_id: Some(result.tournament_id.clone()),
                    match_id: result.match_id.clone(),
                    fingerprint: result.fingerprint.clone(),
                    raw: result.raw.clone(),
                    qbj: result.qbj.clone(),
                    review_required: result.review_required,
                    warnings: result.warnings.clone(),
                    conflict_with: result.conflict_with,
                    expected_definition_revision: result
                        .expected_definition_revision
                        .and_then(|revision| u64::try_from(revision).ok()),
                    expected_definition_digest: result.expected_definition_digest,
                    submitted_definition_revision: result
                        .submitted_definition_revision
                        .and_then(|revision| u64::try_from(revision).ok()),
                    submitted_definition_digest: result.submitted_definition_digest,
                });
            if let Ok(mut sessions) = self.session_snapshots.lock() {
                sessions
                    .entry(session_id.clone())
                    .or_insert(ServerSessionSnapshot {
                        session_id,
                        room_id: result.room_id,
                        match_id: result.match_id,
                        device_id: None,
                        operator_name: None,
                        status: qbtcp_server::SessionStatus::FinalReceived,
                        resumable: false,
                        result_received: true,
                        progress_sequence: None,
                        updated_at: result.received_at,
                    });
            }
        }
    }

    pub fn refresh_from_document(&self, document: Option<&Value>) {
        let tournament = tournament_from_document(document);
        if let Ok(mut current) = self.tournament.write() {
            *current = tournament;
        }

        let rooms = rooms_from_document(document);
        let assignments = assignments_from_document(document);
        let next_room_states: HashMap<String, bool> = rooms
            .iter()
            .map(|room| (room.id.clone(), room.enabled))
            .collect();
        let next_assignment_keys: HashMap<String, String> = assignments
            .iter()
            .map(|(room_id, assignment)| (room_id.clone(), assignment.key.clone()))
            .collect();

        let previous_room_states = self
            .room_states
            .lock()
            .map(|states| states.clone())
            .unwrap_or_default();
        let previous_assignment_keys = self
            .assignment_keys
            .lock()
            .map(|keys| keys.clone())
            .unwrap_or_default();
        // A disabled/removed room loses all volatile tracking and terminal snapshots. A room
        // receiving a replacement assignment loses only its operational tracking; retained
        // terminal results remain available for Director audit and recovery.
        let mut cleanup_rooms = HashSet::new();
        let mut assignment_changed_rooms = HashSet::new();

        for (room_id, was_enabled) in &previous_room_states {
            if *was_enabled && !next_room_states.get(room_id).copied().unwrap_or(false) {
                cleanup_rooms.insert(room_id.clone());
            }
        }
        for room_id in previous_assignment_keys
            .keys()
            .chain(next_assignment_keys.keys())
        {
            if previous_assignment_keys.get(room_id) != next_assignment_keys.get(room_id) {
                assignment_changed_rooms.insert(room_id.clone());
            }
        }

        let previous_room_ids: HashSet<String> = previous_room_states.keys().cloned().collect();
        let next_room_ids: HashSet<String> = next_room_states.keys().cloned().collect();
        for removed in previous_room_ids.difference(&next_room_ids) {
            self.memory.remove_room(removed);
        }
        for room in &rooms {
            self.memory.set_room(room.clone());
        }

        let previous_assignment_ids: HashSet<String> =
            previous_assignment_keys.keys().cloned().collect();
        let next_assignment_ids: HashSet<String> = next_assignment_keys.keys().cloned().collect();
        for removed in previous_assignment_ids.difference(&next_assignment_ids) {
            self.memory.set_assignment(
                removed.clone(),
                AssignmentState::None(AssignmentMeta::default()),
            );
        }
        for (room_id, assignment) in assignments {
            self.memory.set_assignment(room_id, assignment.state);
        }

        if let Ok(mut states) = self.room_states.lock() {
            *states = next_room_states;
        }
        if let Ok(mut keys) = self.assignment_keys.lock() {
            *keys = next_assignment_keys;
        }
        let tracking_cleanup_rooms = cleanup_rooms
            .union(&assignment_changed_rooms)
            .cloned()
            .collect::<HashSet<_>>();
        let preserve_terminal_snapshots = assignment_changed_rooms
            .difference(&cleanup_rooms)
            .cloned()
            .collect::<HashSet<_>>();
        self.cleanup_room_tracking(&tracking_cleanup_rooms, &preserve_terminal_snapshots);
    }

    fn cleanup_room_tracking(
        &self,
        room_ids: &HashSet<String>,
        preserve_terminal_snapshots: &HashSet<String>,
    ) {
        if room_ids.is_empty() {
            return;
        }
        let progress_ids = self
            .progress
            .lock()
            .map(|mut progress| {
                let ids = progress
                    .values()
                    .filter(|record| room_ids.contains(&record.room_id))
                    .map(|record| record.session_id.clone())
                    .collect::<Vec<_>>();
                progress.retain(|_, record| !room_ids.contains(&record.room_id));
                ids
            })
            .unwrap_or_default();
        if let Ok(mut presence) = self.presence.lock() {
            presence.retain(|(room_id, _), _| !room_ids.contains(room_id));
        }
        if let Ok(mut sessions) = self.session_rooms.lock() {
            sessions.retain(|_, room_id| !room_ids.contains(room_id));
        }
        if let Ok(mut snapshots) = self.session_snapshots.lock() {
            snapshots.retain(|_, snapshot| {
                !room_ids.contains(&snapshot.room_id)
                    || (preserve_terminal_snapshots.contains(&snapshot.room_id)
                        && snapshot.status == qbtcp_server::SessionStatus::FinalReceived)
            });
        }
        if let Ok(mut paired) = self.paired_rooms.lock() {
            paired.retain(|room_id| !room_ids.contains(room_id));
        }
        for room_id in room_ids {
            self.memory.clear_presence(room_id, None);
        }
        for session_id in progress_ids {
            self.memory.clear_progress(&session_id);
        }
    }

    pub fn tournament_name(&self) -> String {
        self.tournament
            .read()
            .map(|value| value.name.clone())
            .unwrap_or_else(|_| "QBSheet Director".to_owned())
    }

    pub fn enabled_rooms(&self) -> Vec<RoomInfo> {
        <MemoryState as QbtcpState>::rooms(&self.memory)
            .unwrap_or_default()
            .into_iter()
            .filter(|room| room.enabled)
            .collect()
    }

    pub fn enabled_room_ids(&self) -> HashSet<String> {
        self.enabled_rooms()
            .into_iter()
            .map(|room| room.id)
            .collect()
    }

    pub fn paired_room_count(&self) -> usize {
        self.paired_rooms
            .lock()
            .map(|rooms| rooms.len())
            .unwrap_or_default()
    }

    /// Rooms among `room_ids` a scorer is connected to right now.
    ///
    /// Director validates a room move against the QBTCP sessions in its own document, and that
    /// document only learns about pairings on its once-per-second poll. A scorer who pairs between
    /// two polls is invisible to that validation, so the move is permitted and the reassignment it
    /// saves runs `cleanup_room_tracking` over both rooms and drops the live session. This is the
    /// authoritative answer to "is anyone in there" at the moment it is asked.
    ///
    /// Only self-limiting tracking counts: heartbeat presence, a room-bound open session, and its
    /// live progress. All three are released when the device stops heartbeating or the session
    /// ends. Retained terminal and resumable-abandoned snapshots are deliberately excluded — they
    /// outlive the scorer, and whether they still matter depends on the scheduled game's status,
    /// which only the Director document knows.
    pub fn rooms_with_live_scorers(
        &self,
        room_ids: &HashSet<String>,
    ) -> Result<Vec<String>, ServerError> {
        if room_ids.is_empty() {
            return Ok(Vec::new());
        }
        let mut occupied: HashSet<String> = HashSet::new();
        let presence = self.presence.lock().map_err(|_| ServerError::Unavailable)?;
        for (room_id, _) in presence.keys() {
            if room_ids.contains(room_id) {
                occupied.insert(room_id.clone());
            }
        }
        let sessions = self
            .session_rooms
            .lock()
            .map_err(|_| ServerError::Unavailable)?;
        for room_id in sessions.values() {
            if room_ids.contains(room_id) {
                occupied.insert(room_id.clone());
            }
        }
        let progress = self.progress.lock().map_err(|_| ServerError::Unavailable)?;
        for record in progress.values() {
            if room_ids.contains(&record.room_id) {
                occupied.insert(record.room_id.clone());
            }
        }
        let mut rooms: Vec<String> = occupied.into_iter().collect();
        rooms.sort();
        Ok(rooms)
    }

    pub fn snapshot(&self) -> Result<ServerSnapshot, ServerError> {
        let results = self
            .memory
            .result_summaries()
            .into_iter()
            .map(|summary| {
                let raw = self.memory.raw_result(&summary.id);
                ServerResultSnapshot {
                    id: summary.id,
                    session_id: summary.session_id,
                    tournament_id: summary.tournament_id,
                    match_id: summary.match_id,
                    scheduled_game_id: None,
                    fingerprint: summary.fingerprint,
                    review_required: summary.review_required,
                    warnings: summary.warnings,
                    conflict_with: summary.conflict_with,
                    expected_definition_revision: summary.expected_definition_revision,
                    expected_definition_digest: summary.expected_definition_digest,
                    submitted_definition_revision: summary.submitted_definition_revision,
                    submitted_definition_digest: summary.submitted_definition_digest,
                    qbj: raw
                        .as_deref()
                        .and_then(|bytes| serde_json::from_slice::<Value>(bytes).ok()),
                    raw_base64: raw.map(|bytes| BASE64.encode(bytes)),
                }
            })
            .collect();
        let progress = self
            .progress
            .lock()
            .map_err(|_| ServerError::Unavailable)
            .map(|records| {
                records
                    .values()
                    .cloned()
                    .map(|record| ServerProgressSnapshot {
                        session_id: record.session_id,
                        room_id: record.room_id,
                        sequence: record.sequence,
                        match_state: record.match_state,
                        received_at: record.received_at,
                    })
                    .collect()
            })?;
        let presence = self
            .presence
            .lock()
            .map_err(|_| ServerError::Unavailable)
            .map(|records| {
                records
                    .values()
                    .cloned()
                    .map(|record| ServerPresenceSnapshot {
                        room_id: record.room_id,
                        room_name: record.room_name,
                        device_id: record.device_id,
                        operator_name: record.operator_name,
                        update: record.update,
                        observed_at: record.observed_at,
                    })
                    .collect()
            })?;
        let sessions = self
            .session_snapshots
            .lock()
            .map_err(|_| ServerError::Unavailable)
            .map(|records| {
                let mut values = records.values().cloned().collect::<Vec<_>>();
                values.sort_by(|left, right| left.session_id.cmp(&right.session_id));
                values
            })?;
        let help = latest_help_requests(&self.memory.help_events());
        let roster_amendments = self
            .memory
            .roster_amendments()
            .into_iter()
            .map(|record| ServerRosterAmendmentSnapshot {
                session_id: record.session_id,
                amendment: record.amendment,
            })
            .collect();
        let tournament_id = self
            .tournament
            .read()
            .map_err(|_| ServerError::Unavailable)
            .map(|tournament| Some(tournament.id.clone()))?;
        Ok(ServerSnapshot {
            tournament_id,
            results,
            progress,
            presence,
            sessions,
            help,
            roster_amendments,
        })
    }

    fn recompute_paired_room(&self, room_id: &str) {
        let has_presence = self
            .presence
            .lock()
            .map(|presence| presence.keys().any(|(room, _)| room == room_id))
            .unwrap_or(false);
        let has_session = self
            .session_rooms
            .lock()
            .map(|sessions| sessions.values().any(|room| room == room_id))
            .unwrap_or(false);
        if let Ok(mut paired) = self.paired_rooms.lock() {
            if has_presence || has_session {
                paired.insert(room_id.to_owned());
            } else {
                paired.remove(room_id);
            }
        }
    }
}

impl QbtcpState for DirectorQbtcpState {
    fn tournament(&self) -> Result<TournamentInfo, StateError> {
        self.tournament
            .read()
            .map(|value| value.clone())
            .map_err(|_| StateError::Unavailable)
    }

    fn rooms(&self) -> Result<Vec<RoomInfo>, StateError> {
        <MemoryState as QbtcpState>::rooms(&self.memory)
    }

    fn assignment(&self, room_id: &str) -> Result<AssignmentState, StateError> {
        <MemoryState as QbtcpState>::assignment(&self.memory, room_id)
    }

    fn record_presence(&self, record: PresenceRecord) -> Result<(), StateError> {
        <MemoryState as QbtcpState>::record_presence(&self.memory, record.clone())?;
        self.presence
            .lock()
            .map_err(|_| StateError::Unavailable)?
            .insert(
                (record.room_id.clone(), record.device_id.clone()),
                record.clone(),
            );
        if let Ok(mut rooms) = self.paired_rooms.lock() {
            rooms.insert(record.room_id.clone());
        }
        if let Ok(mut sessions) = self.session_snapshots.lock() {
            let open_session_ids = sessions
                .values()
                .filter(|session| {
                    session.room_id == record.room_id
                        && session.device_id.is_none()
                        && session.status == qbtcp_server::SessionStatus::Open
                })
                .map(|session| session.session_id.clone())
                .collect::<Vec<_>>();
            if let Some(session_id) = open_session_ids
                .first()
                .filter(|_| open_session_ids.len() == 1)
            {
                if let Some(session) = sessions.get_mut(session_id) {
                    session.device_id = Some(record.device_id);
                    session.operator_name = record.operator_name;
                    session.updated_at = record.observed_at;
                }
            }
        }
        Ok(())
    }

    fn record_progress(&self, record: ProgressRecord) -> Result<(), StateError> {
        <MemoryState as QbtcpState>::record_progress(&self.memory, record.clone())?;
        let mut progress = self.progress.lock().map_err(|_| StateError::Unavailable)?;
        if progress
            .get(&record.session_id)
            .map_or(true, |current| record.sequence > current.sequence)
        {
            let session_id = record.session_id.clone();
            let room_id = record.room_id.clone();
            let sequence = record.sequence;
            let received_at = record.received_at.clone();
            progress.insert(session_id.clone(), record);
            if let Ok(mut sessions) = self.session_snapshots.lock() {
                let session = sessions
                    .entry(session_id.clone())
                    .or_insert(ServerSessionSnapshot {
                        session_id,
                        room_id,
                        match_id: None,
                        device_id: None,
                        operator_name: None,
                        status: qbtcp_server::SessionStatus::Open,
                        resumable: true,
                        result_received: false,
                        progress_sequence: None,
                        updated_at: received_at.clone(),
                    });
                if session
                    .progress_sequence
                    .map_or(true, |current| sequence > current)
                {
                    session.progress_sequence = Some(sequence);
                    session.updated_at = received_at;
                }
            }
        }
        Ok(())
    }

    fn clear_presence(&self, room_id: &str, device_id: Option<&str>) -> Result<(), StateError> {
        MemoryState::clear_presence(&self.memory, room_id, device_id);
        self.presence
            .lock()
            .map_err(|_| StateError::Unavailable)?
            .retain(|(presence_room, presence_device), _| {
                presence_room != room_id
                    || device_id.is_some_and(|device| device != presence_device)
            });
        self.recompute_paired_room(room_id);
        Ok(())
    }

    fn clear_progress(&self, session_id: &str) -> Result<(), StateError> {
        MemoryState::clear_progress(&self.memory, session_id);
        self.progress
            .lock()
            .map_err(|_| StateError::Unavailable)?
            .remove(session_id);
        Ok(())
    }

    fn record_result(&self, submission: ResultSubmission) -> Result<ResultDisposition, StateError> {
        let snapshot = submission.clone();
        let disposition = <MemoryState as QbtcpState>::record_result(&self.memory, submission)?;
        if let Some(store) = self.qbtcp_store.as_ref() {
            let tournament_id = self
                .tournament
                .read()
                .map(|tournament| tournament.id.clone())
                .map_err(|_| StateError::Unavailable)?;
            store
                .save_qbtcp_result(&tournament_id, &disposition, &snapshot)
                .map_err(|_| StateError::SaveFailed)?;
        }
        Ok(disposition)
    }

    fn add_roster_amendment(
        &self,
        request: RosterAmendmentRequest,
    ) -> Result<RosterAmendment, StateError> {
        <MemoryState as QbtcpState>::add_roster_amendment(&self.memory, request)
    }

    fn record_session_event(&self, event: SessionEvent) -> Result<(), StateError> {
        <MemoryState as QbtcpState>::record_session_event(&self.memory, event.clone())?;
        let now = qbtcp_server::now_iso();
        let opened_presence = match &event {
            SessionEvent::Opened { room_id, .. } => {
                self.presence.lock().ok().and_then(|presence| {
                    let candidates = presence
                        .values()
                        .filter(|record| record.room_id == *room_id)
                        .collect::<Vec<_>>();
                    (candidates.len() == 1).then(|| {
                        let record = candidates[0];
                        (
                            record.device_id.clone(),
                            record.operator_name.clone(),
                            record.observed_at.clone(),
                        )
                    })
                })
            }
            SessionEvent::Expired { .. }
            | SessionEvent::ResultRetained { .. }
            | SessionEvent::WriterTaken { .. } => None,
        };
        let mut sessions = self
            .session_snapshots
            .lock()
            .map_err(|_| StateError::Unavailable)?;
        let mut clear_progress_session_id = None;
        let mut recompute_room_id = None;
        match &event {
            SessionEvent::Opened {
                session_id,
                room_id,
                match_id,
                ..
            } => {
                sessions.insert(
                    session_id.clone(),
                    ServerSessionSnapshot {
                        session_id: session_id.clone(),
                        room_id: room_id.clone(),
                        match_id: Some(match_id.clone()),
                        device_id: opened_presence.as_ref().map(|presence| presence.0.clone()),
                        operator_name: opened_presence
                            .as_ref()
                            .and_then(|presence| presence.1.clone()),
                        status: qbtcp_server::SessionStatus::Open,
                        resumable: true,
                        result_received: false,
                        progress_sequence: None,
                        updated_at: opened_presence
                            .as_ref()
                            .map(|presence| presence.2.clone())
                            .unwrap_or_else(|| now.clone()),
                    },
                );
                self.session_rooms
                    .lock()
                    .map_err(|_| StateError::Unavailable)?
                    .insert(session_id.clone(), room_id.clone());
                if let Ok(mut rooms) = self.paired_rooms.lock() {
                    rooms.insert(room_id.clone());
                }
            }
            SessionEvent::Expired {
                session_id,
                room_id,
            } => {
                let session = sessions
                    .entry(session_id.clone())
                    .or_insert(ServerSessionSnapshot {
                        session_id: session_id.clone(),
                        room_id: room_id.clone(),
                        match_id: None,
                        device_id: None,
                        operator_name: None,
                        status: qbtcp_server::SessionStatus::Abandoned,
                        resumable: true,
                        result_received: false,
                        progress_sequence: None,
                        updated_at: now.clone(),
                    });
                if !session.result_received {
                    session.status = qbtcp_server::SessionStatus::Abandoned;
                    session.resumable = true;
                    session.updated_at = now.clone();
                }
                self.session_rooms
                    .lock()
                    .map_err(|_| StateError::Unavailable)?
                    .remove(session_id);
                clear_progress_session_id = Some(session_id.clone());
                recompute_room_id = Some(room_id.clone());
            }
            SessionEvent::ResultRetained { session_id, .. } => {
                let session = sessions
                    .entry(session_id.clone())
                    .or_insert(ServerSessionSnapshot {
                        session_id: session_id.clone(),
                        room_id: String::new(),
                        match_id: None,
                        device_id: None,
                        operator_name: None,
                        status: qbtcp_server::SessionStatus::FinalReceived,
                        resumable: false,
                        result_received: true,
                        progress_sequence: None,
                        updated_at: now.clone(),
                    });
                session.status = qbtcp_server::SessionStatus::FinalReceived;
                session.resumable = false;
                session.result_received = true;
                session.updated_at = now.clone();
                let room_id = self
                    .session_rooms
                    .lock()
                    .map_err(|_| StateError::Unavailable)?
                    .remove(session_id);
                clear_progress_session_id = Some(session_id.clone());
                recompute_room_id = room_id;
            }
            SessionEvent::WriterTaken { .. } => {}
        }
        drop(sessions);
        if let Some(session_id) = clear_progress_session_id {
            self.clear_progress(&session_id)?;
        }
        if let Some(room_id) = recompute_room_id {
            self.recompute_paired_room(&room_id);
        }
        Ok(())
    }

    fn record_help_event(&self, event: qbtcp_server::HelpEvent) -> Result<(), StateError> {
        <MemoryState as QbtcpState>::record_help_event(&self.memory, event)
    }
}

fn assignment_key(assignment: &AssignedAssignment) -> String {
    format!(
        "{}|{:?}|{:?}|{}",
        assignment.match_id,
        assignment.meta.round_revision,
        assignment.meta.assignment_revision,
        qbtcp_server::result_fingerprint(&assignment.qbj)
    )
}

fn latest_help_requests(events: &[qbtcp_server::HelpEvent]) -> Vec<qbtcp_server::HelpRequest> {
    let mut by_id = HashMap::new();
    for event in events {
        let request = match event {
            qbtcp_server::HelpEvent::Opened(request)
            | qbtcp_server::HelpEvent::Cancelled(request)
            | qbtcp_server::HelpEvent::Resolved(request) => request,
        };
        by_id.insert(request.id.clone(), request.clone());
    }
    let mut requests = by_id.into_values().collect::<Vec<_>>();
    requests.sort_by(|left, right| {
        left.created_at
            .cmp(&right.created_at)
            .then(left.id.cmp(&right.id))
    });
    requests
}

fn tournament_from_document(document: Option<&Value>) -> TournamentInfo {
    let tournament = document
        .and_then(Value::as_object)
        .and_then(|root| root.get("tournament"))
        .and_then(Value::as_object);
    TournamentInfo {
        id: string_field(tournament, "id").unwrap_or_else(|| "director".to_owned()),
        name: string_field(tournament, "name").unwrap_or_else(|| "QBSheet Director".to_owned()),
        qbj_version: qbtcp_server::QBJ_VERSION.to_owned(),
    }
}

fn rooms_from_document(document: Option<&Value>) -> Vec<RoomInfo> {
    let Some(rooms) = document
        .and_then(Value::as_object)
        .and_then(|root| root.get("rooms"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };

    rooms
        .iter()
        .filter_map(Value::as_object)
        .filter_map(|room| {
            let id = string_field(Some(room), "id")?;
            let name = string_field(Some(room), "name").unwrap_or_else(|| id.clone());
            let available = room
                .get("available")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let status = string_field(Some(room), "status");
            // `available` controls future assignment. Keep a live/help room enabled so changing
            // next-round availability cannot tear down an active scorer session.
            let enabled = status.as_deref() != Some("offline")
                && (available || matches!(status.as_deref(), Some("live" | "help")));
            let accessibility = string_field(Some(room), "accessibility").or_else(|| {
                room.get("accessible")
                    .and_then(Value::as_bool)
                    .filter(|accessible| *accessible)
                    .map(|_| "Accessible".to_owned())
            });
            let description = [
                string_field(Some(room), "building"),
                string_field(Some(room), "floor"),
                accessibility,
                string_field(Some(room), "directions"),
                // Explicitly named public fields are safe to project; arbitrary/internal notes are
                // intentionally not included in a scorekeeper-visible description.
                string_field(Some(room), "publicDescription")
                    .or_else(|| string_field(Some(room), "public_description")),
            ]
            .into_iter()
            .flatten()
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>();
            Some(RoomInfo {
                id,
                name,
                description: (!description.is_empty()).then(|| description.join(" · ")),
                enabled,
            })
        })
        .collect()
}

/// Project a released scheduled game into the one-game QBJ assignment profile.
///
/// Imported assignments keep their original QBJ when one is present. Director-created schedules do
/// not have question text yet, but they do have enough durable information to issue a truthful,
/// playable assignment: scoring rules, rosters, phase/round context, packet identity, and the
/// unplayed Match. The scorer supplies the questions in the room, just as it does for a manual QBJ
/// assignment. No scores, question content, or credentials are invented here.
fn assignments_from_document(document: Option<&Value>) -> Vec<(String, ProjectedAssignment)> {
    let Some(root) = document.and_then(Value::as_object) else {
        return Vec::new();
    };
    let Some(scheduled_games) = root.get("scheduledGames").and_then(Value::as_array) else {
        return Vec::new();
    };

    let eligible_rooms: HashSet<String> = rooms_from_document(document)
        .into_iter()
        .filter(|room| room.enabled)
        .map(|room| room.id)
        .collect();
    let rounds = root
        .get("rounds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter_map(|round| string_field(Some(round), "id").map(|id| (id, round)))
        .collect::<HashMap<_, _>>();
    let teams = root
        .get("teams")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter_map(|team| {
            let id = string_field(Some(team), "id")?;
            let name = string_field(Some(team), "displayName")
                .or_else(|| string_field(Some(team), "name"))
                .unwrap_or_else(|| id.clone());
            Some((id, name))
        })
        .collect::<HashMap<_, _>>();
    let games = root
        .get("games")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter_map(|game| string_field(Some(game), "scheduledGameId").map(|id| (id, game)))
        .collect::<HashMap<_, _>>();
    let pending_game_ids: HashSet<String> = root
        .get("submissions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter(|submission| {
            matches!(
                string_field(Some(submission), "status").as_deref(),
                Some("received" | "review")
            )
        })
        .filter_map(|submission| string_field(Some(submission), "gameId"))
        .collect();
    let pending_scheduled_ids: HashSet<String> = games
        .values()
        .filter_map(|game| {
            let game_id = string_field(Some(game), "id")?;
            if !pending_game_ids.contains(&game_id) {
                return None;
            }
            string_field(Some(game), "scheduledGameId")
        })
        .collect();

    let mut active_by_room = HashMap::<String, Vec<&Map<String, Value>>>::new();
    for scheduled in scheduled_games.iter().filter_map(Value::as_object) {
        let Some(status) = string_field(Some(scheduled), "status") else {
            continue;
        };
        let Some(scheduled_id) = string_field(Some(scheduled), "id") else {
            continue;
        };
        if (!matches!(status.as_str(), "released" | "live" | "submitted")
            && !pending_scheduled_ids.contains(&scheduled_id))
            || scheduled
                .get("bye")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        {
            continue;
        }
        let Some(room_id) = string_field(Some(scheduled), "roomId") else {
            continue;
        };
        if !eligible_rooms.contains(&room_id) {
            continue;
        }
        active_by_room.entry(room_id).or_default().push(scheduled);
    }

    active_by_room
        .into_iter()
        .filter_map(|(room_id, scheduled_games)| {
            if scheduled_games.len() > 1 {
                let mut scheduled_ids = scheduled_games
                    .iter()
                    .filter_map(|scheduled| string_field(Some(scheduled), "id"))
                    .collect::<Vec<_>>();
                scheduled_ids.sort_unstable();
                return Some((
                    room_id,
                    ProjectedAssignment {
                        key: format!(
                            "blocked|{DUPLICATE_ASSIGNMENT_REASON}|{}",
                            scheduled_ids.join(",")
                        ),
                        state: AssignmentState::Blocked {
                            reason: DUPLICATE_ASSIGNMENT_REASON.to_owned(),
                            message: DUPLICATE_ASSIGNMENT_MESSAGE.to_owned(),
                            meta: AssignmentMeta::default(),
                        },
                    },
                ));
            }

            let scheduled = scheduled_games.first()?;
            let scheduled_id = string_field(Some(scheduled), "id")?;
            if string_field(Some(scheduled), "status").as_deref() == Some("submitted")
                || pending_scheduled_ids.contains(&scheduled_id)
            {
                return Some((
                    room_id,
                    ProjectedAssignment {
                        key: format!("blocked|{UNRESOLVED_RESULT_REASON}|{scheduled_id}"),
                        state: AssignmentState::Blocked {
                            reason: UNRESOLVED_RESULT_REASON.to_owned(),
                            message: UNRESOLVED_RESULT_MESSAGE.to_owned(),
                            meta: AssignmentMeta::default(),
                        },
                    },
                ));
            }
            let round_id = string_field(Some(scheduled), "roundId")?;
            let round = rounds.get(&round_id)?;
            let packet_id = string_field(Some(scheduled), "packetId")
                .or_else(|| string_field(Some(round), "packetId"));
            let retired_packet = packet_id.as_ref().and_then(|id| {
                root.get("packets")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_object)
                    .find(|packet| {
                        string_field(Some(packet), "id").as_deref() == Some(id.as_str())
                            && packet
                                .get("retired")
                                .and_then(Value::as_bool)
                                .unwrap_or(false)
                    })
            });
            if retired_packet.is_some() {
                return Some((
                    room_id,
                    ProjectedAssignment {
                        key: format!("blocked|{RETIRED_PACKET_REASON}|{scheduled_id}"),
                        state: AssignmentState::Blocked {
                            reason: RETIRED_PACKET_REASON.to_owned(),
                            message: RETIRED_PACKET_MESSAGE.to_owned(),
                            meta: AssignmentMeta::default(),
                        },
                    },
                ));
            }
            let round_number = u32_field(Some(round), "number").filter(|number| *number > 0)?;
            let left_team_id = string_field(Some(scheduled), "leftTeamId")?;
            let right_team_id = string_field(Some(scheduled), "rightTeamId")?;
            let left_team = teams
                .get(&left_team_id)
                .cloned()
                .unwrap_or_else(|| left_team_id.clone());
            let right_team = teams
                .get(&right_team_id)
                .cloned()
                .unwrap_or_else(|| right_team_id.clone());

            let qbj = games
                .get(&scheduled_id)
                .and_then(|game| game.get("rawQbj"))
                .filter(|value| qbtcp_server::is_qbj_like(value))
                .cloned()
                .or_else(|| {
                    ["assignmentQbj", "qbj", "assignment"]
                        .iter()
                        .filter_map(|key| scheduled.get(*key))
                        .find(|value| qbtcp_server::is_qbj_like(value))
                        .cloned()
                })
                .or_else(|| generated_assignment(root, scheduled, round, &room_id))?;
            let (_, qbj_match_id) = qbtcp_server::qbj_identity(&qbj);
            let mut assignment =
                AssignedAssignment::new(qbj_match_id.unwrap_or_else(|| scheduled_id.clone()), qbj);
            assignment.round_number = round_number;
            assignment.round_name = string_field(Some(round), "name");
            assignment.left_team = Some(left_team.clone());
            assignment.right_team = Some(right_team.clone());
            assignment.label = Some(format!("{left_team} vs {right_team}"));
            assignment.meta = AssignmentMeta {
                round_revision: u64_field(Some(round), "revision").filter(|revision| *revision > 0),
                assignment_revision: u64_field(Some(scheduled), "assignmentRevision")
                    .filter(|revision| *revision > 0),
                released_round: Some(round_number),
                ..AssignmentMeta::default()
            };
            let key = assignment_key(&assignment);
            Some((
                room_id,
                ProjectedAssignment {
                    key,
                    state: AssignmentState::Assigned(assignment),
                },
            ))
        })
        .collect()
}

/// Snapshot pinned at issue time for one scheduled game (#667).
///
/// A game whose definition was pinned must be generated from its snapshot, never from whatever
/// the tournament defaults have become since. An explicit `definitionSnapshotId` reference wins;
/// otherwise the newest non-superseded revision for the game wins.
fn snapshot_for<'a>(
    root: &'a Map<String, Value>,
    scheduled: &Map<String, Value>,
) -> Option<&'a Map<String, Value>> {
    let scheduled_id = string_field(Some(scheduled), "id")?;
    let definitions = root.get("gameDefinitions")?.as_array()?;
    if let Some(wanted) = string_field(Some(scheduled), "definitionSnapshotId") {
        return definitions
            .iter()
            .filter_map(Value::as_object)
            .find(|entry| {
                string_field(Some(entry), "scheduledGameId").as_deref()
                    == Some(scheduled_id.as_str())
                    && string_field(Some(entry), "id").as_deref() == Some(wanted.as_str())
            });
    }
    let mut best: Option<&Map<String, Value>> = None;
    for entry in definitions.iter().filter_map(Value::as_object) {
        if string_field(Some(entry), "scheduledGameId").as_deref() != Some(scheduled_id.as_str()) {
            continue;
        }
        if entry
            .get("supersededById")
            .and_then(Value::as_str)
            .is_some()
        {
            continue;
        }
        let revision = entry.get("revision").and_then(Value::as_u64).unwrap_or(0);
        let best_revision = best
            .and_then(|known| known.get("revision"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        if best.is_none() || revision > best_revision {
            best = Some(entry);
        }
    }
    best
}

/// What the pinned-definition lookup found for one scheduled game (#718).
enum SnapshotRules<'a> {
    /// No explicit pinned reference: derive from live snapshots or current defaults.
    Unissued,
    /// A pinned snapshot resolved; its stored rules object shares the Director
    /// camelCase shape `generated_scoring_rules` already accepts.
    Pinned(&'a Value),
    /// An explicit `definitionSnapshotId` names a snapshot that cannot be
    /// resolved (or carries no rules): fail closed, never fall back to mutable
    /// tournament defaults.
    Dangling,
}

/// Rules pinned at issue time for one scheduled game, preserving the
/// distinction between unpinned and invalid pinned references (#718).
fn snapshot_rules_status_for<'a>(
    root: &'a Map<String, Value>,
    scheduled: &Map<String, Value>,
) -> SnapshotRules<'a> {
    let explicit = string_field(Some(scheduled), "definitionSnapshotId").is_some();
    match snapshot_for(root, scheduled).and_then(|entry| entry.get("rules")) {
        Some(rules) => SnapshotRules::Pinned(rules),
        None if explicit => SnapshotRules::Dangling,
        None => SnapshotRules::Unissued,
    }
}

fn generated_assignment(
    root: &Map<String, Value>,
    scheduled: &Map<String, Value>,
    round: &Map<String, Value>,
    room_id: &str,
) -> Option<Value> {
    let tournament = root.get("tournament")?.as_object()?;
    let tournament_id = string_field(Some(tournament), "id")?;
    let tournament_name =
        string_field(Some(tournament), "name").unwrap_or_else(|| "QBSheet Director".to_owned());
    let scheduled_id = string_field(Some(scheduled), "id")?;
    let round_id = string_field(Some(round), "id")?;
    let round_number = u32_field(Some(round), "number").filter(|number| *number > 0)?;
    let phase_id = string_field(Some(round), "phaseId").unwrap_or_else(|| "phase-1".to_owned());
    let phase = root
        .get("phases")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .find(|phase| string_field(Some(phase), "id").as_deref() == Some(phase_id.as_str()));
    let phase_name = phase
        .and_then(|phase| string_field(Some(phase), "name"))
        .unwrap_or_else(|| "Tournament".to_owned());
    let round_name = string_field(Some(round), "name").unwrap_or_else(|| round_number.to_string());
    let left_id = string_field(Some(scheduled), "leftTeamId")?;
    let right_id = string_field(Some(scheduled), "rightTeamId")?;
    let left = generated_team(root, &left_id)?;
    let right = generated_team(root, &right_id)?;
    let left_name = left.get("name").and_then(Value::as_str)?.to_owned();
    let right_name = right.get("name").and_then(Value::as_str)?.to_owned();
    let left_registration_id = format!("registration-{left_id}");
    let right_registration_id = format!("registration-{right_id}");
    let rules_id = format!("scoring-rules-{tournament_id}");
    let room_name = root
        .get("rooms")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .find(|room| string_field(Some(room), "id").as_deref() == Some(room_id))
        .and_then(|room| string_field(Some(room), "name"))
        .unwrap_or_else(|| room_id.to_owned());

    let packet_id =
        string_field(Some(scheduled), "packetId").or_else(|| string_field(Some(round), "packetId"));
    let packet = packet_id.as_ref().and_then(|id| {
        root.get("packets")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_object)
            .find(|packet| string_field(Some(packet), "id").as_deref() == Some(id.as_str()))
    });
    let packet_name = packet
        .and_then(|packet| string_field(Some(packet), "name"))
        .or_else(|| packet_id.clone());

    // Interchange documents keep rules at the root; the native Director state keeps them under
    // `tournament`. Accept both shapes without guessing a missing timed flag. A pinned
    // definition snapshot always wins over either: the issued game keeps the truth it was
    // issued under no matter how the tournament defaults moved since. A dangling pinned
    // reference fails closed like the file/USB builder instead of adopting live defaults.
    let rules_value = match snapshot_rules_status_for(root, scheduled) {
        SnapshotRules::Pinned(rules) => Some(rules),
        SnapshotRules::Dangling => return None,
        SnapshotRules::Unissued => root.get("rules").or_else(|| tournament.get("rules")),
    };
    let rules = generated_scoring_rules(rules_value, &rules_id);
    let mut qbtcp_extension = json!({
        "version": 1,
        "round_revision": u64_field(Some(round), "revision").unwrap_or(1),
        "assignment_revision": u64_field(Some(scheduled), "assignmentRevision").unwrap_or(1),
        "room_id": room_id
    });
    // The definition identity the room must score under and echo back (#670). Present exactly
    // when the file builder would also emit it: a pinned snapshot is active for this game.
    if let Some(snapshot) = snapshot_for(root, scheduled) {
        if let Some(revision) = snapshot
            .get("revision")
            .and_then(Value::as_u64)
            .filter(|id| *id > 0)
        {
            qbtcp_extension["definition_revision"] = json!(revision);
        }
        if let Some(digest) = snapshot.get("digest").and_then(Value::as_str) {
            qbtcp_extension["definition_digest"] = json!(digest);
        }
    }
    // The canonical file builder always carries the timed room-procedure
    // handoff in `_qbtcp` when rules are present, read from the top-level
    // `timed` TournamentRules flag (#783).
    if rules_value.and_then(Value::as_object).is_some() {
        qbtcp_extension["scorekeeper"] =
            json!({"timed": timed_from_rules(rules_value).unwrap_or(false)});
    }
    let match_object = json!({
        "type": "Match",
        "id": scheduled_id,
        "location": room_name,
        "match_teams": [
            {"team": {"$ref": left_id}},
            {"team": {"$ref": right_id}}
        ],
        "_qbtcp": qbtcp_extension
    });
    let mut round_object = json!({
        "type": "Round",
        "id": round_id,
        "name": round_name,
        "number": round_number,
        "matches": [{"$ref": scheduled_id}]
    });
    if let (Some(packet_id), Some(packet_name)) = (packet_id.as_ref(), packet_name.as_ref()) {
        round_object["packet"] = json!({"type": "Packet", "id": packet_id, "name": packet_name});
    }
    let phase_object = json!({
        "type": "Phase",
        "id": phase_id,
        "name": phase_name,
        "rounds": [{"$ref": round_id}]
    });
    let mut objects = vec![
        json!({
            "type": "Tournament",
            "id": tournament_id,
            "name": tournament_name,
            "scoring_rules": {"$ref": rules_id},
            "registrations": [
                {"$ref": left_registration_id},
                {"$ref": right_registration_id}
            ],
            "phases": [{"$ref": phase_id}]
        }),
        rules,
        json!({
            "type": "Registration",
            "id": left_registration_id,
            "name": left_name,
            "teams": [{"$ref": left_id}]
        }),
        json!({
            "type": "Registration",
            "id": right_registration_id,
            "name": right_name,
            "teams": [{"$ref": right_id}]
        }),
        left,
        right,
        phase_object,
        round_object,
        match_object,
    ];
    if let (Some(packet_id), Some(packet_name)) = (packet_id, packet_name) {
        objects.push(json!({"type": "Packet", "id": packet_id, "name": packet_name}));
    }
    Some(json!({"version": qbtcp_server::QBJ_VERSION, "objects": objects}))
}

fn generated_team(root: &Map<String, Value>, team_id: &str) -> Option<Value> {
    let team = root
        .get("teams")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .find(|team| string_field(Some(team), "id").as_deref() == Some(team_id))?;
    let name = string_field(Some(team), "displayName")
        .or_else(|| string_field(Some(team), "name"))
        .unwrap_or_else(|| team_id.to_owned());
    let players = root
        .get("players")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter(|player| {
            string_field(Some(player), "teamId").as_deref() == Some(team_id)
                && player
                    .get("active")
                    .and_then(Value::as_bool)
                    .unwrap_or(true)
        })
        .filter_map(|player| {
            let id = string_field(Some(player), "id")?;
            let player_name = string_field(Some(player), "name")?;
            Some(json!({
                "type": "Player",
                "id": id,
                "name": player_name,
                "captain": player.get("captain").and_then(Value::as_bool).unwrap_or(false)
            }))
        })
        .collect::<Vec<_>>();
    Some(json!({
        "type": "Team",
        "id": team_id,
        "name": name,
        "registration": {"$ref": format!("registration-{team_id}")},
        "players": players
    }))
}

/// Director rules as a QBJ `ScoringRules`, mirroring the canonical TypeScript
/// builder `scoringRulesObject` in `src/director/transfers/assignment.ts`
/// field for field (#783).
///
/// The rules for staying in sync:
/// - Nullable tiers (`superpowerValue`, `powerValue`, `negValue`) stay absent
///   when JSON null or missing. Director serializes unused tiers as explicit
///   nulls; inventing a default here is the split-brain bug this replaces.
/// - Bonus and lightning blocks are emitted only when the corresponding
///   toggle is on, exactly like the canonical builder.
/// - No legacy snake_case fallbacks and no `answer_types` fallback: the
///   pinned snapshots and Director state this consumes carry the camelCase
///   scalars the canonical builder reads.
/// - Scalar fallbacks below mirror `defaultRules` for degenerate documents
///   that carry no rules object at all; complete `TournamentRules` documents
///   (the only conformance-tested input) never touch them.
fn generated_scoring_rules(value: Option<&Value>, id: &str) -> Value {
    let rules = value.and_then(Value::as_object);
    let superpower = i64_field(rules, "superpowerValue");
    let power = i64_field(rules, "powerValue");
    let tossup = i64_field(rules, "tossupValue").unwrap_or(10);
    let neg = i64_field(rules, "negValue");
    let use_bonuses = rules
        .and_then(|rules| rules.get("useBonuses"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let bonus = i64_field(rules, "bonusValue").unwrap_or(10).max(1);
    let tossup_count = u32_field(rules, "tossupCount")
        .filter(|value| *value > 0)
        .unwrap_or(20);
    let maximum_tossups = i64_field(rules, "maximumTossupCount")
        .map(Value::from)
        .unwrap_or_else(|| Value::from(tossup_count));
    let bonus_parts = u32_field(rules, "bonusParts")
        .filter(|value| *value > 0)
        .unwrap_or(3);
    let minimum_parts_raw = i64_field(rules, "minimumBonusParts");
    let minimum_parts = minimum_parts_raw
        .map(Value::from)
        .unwrap_or_else(|| Value::from(bonus_parts));
    let maximum_bonus_score = i64_field(rules, "maximumBonusScore")
        .map(Value::from)
        .unwrap_or_else(|| Value::from(bonus * i64::from(bonus_parts)));
    let bonus_divisor = i64_field(rules, "bonusDivisor").unwrap_or(bonus);
    let maximum_players = u32_field(rules, "maximumActivePlayers")
        .filter(|value| *value > 0)
        .unwrap_or(4);
    let bouncebacks = rules
        .and_then(|rules| rules.get("bouncebacks"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let overtime_minimum = i64_field(rules, "overtimeTossupCount").unwrap_or(1).max(1);
    let overtime_bonuses = use_bonuses
        && rules
            .and_then(|rules| rules.get("overtimeBonuses"))
            .and_then(Value::as_bool)
            .unwrap_or(true);
    let lightning = rules
        .and_then(|rules| rules.get("lightning"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let lightning_count = u32_field(rules, "lightningCountPerTeam")
        .filter(|value| *value > 0)
        .unwrap_or(1);
    let lightning_divisor = i64_field(rules, "lightningDivisor").unwrap_or(10).max(1);

    let mut answer_types = Vec::new();
    if let Some(value) = superpower {
        answer_types.push(json!({"type": "AnswerType", "id": "answer-superpower", "value": value, "label": "Superpower", "short_label": "SP", "awards_bonus": use_bonuses}));
    }
    if let Some(value) = power {
        answer_types.push(json!({"type": "AnswerType", "id": "answer-power", "value": value, "label": "Power", "short_label": "P", "awards_bonus": use_bonuses}));
    }
    answer_types.push(json!({"type": "AnswerType", "id": "answer-correct", "value": tossup, "label": "Correct", "short_label": "C", "awards_bonus": use_bonuses}));
    if let Some(value) = neg {
        answer_types.push(json!({"type": "AnswerType", "id": "answer-neg", "value": value, "label": "Neg", "short_label": "N", "awards_bonus": false}));
    }

    // The scorer derives this same divisor from every answer value (negs
    // included), the bonus divisor, and the lightning divisor.
    let mut divisor_inputs = Vec::new();
    if let Some(value) = superpower {
        divisor_inputs.push(value);
    }
    if let Some(value) = power {
        divisor_inputs.push(value);
    }
    divisor_inputs.push(tossup);
    if let Some(value) = neg {
        divisor_inputs.push(value);
    }
    if use_bonuses {
        divisor_inputs.push(bonus_divisor);
    }
    if lightning {
        divisor_inputs.push(lightning_divisor);
    }
    let mut output = json!({
        "type": "ScoringRules",
        "id": id,
        "name": "Director scoring rules",
        "teams_per_match": 2,
        "maximum_players_per_team": maximum_players,
        "regulation_tossup_count": tossup_count,
        "maximum_regulation_tossup_count": maximum_tossups,
        "minimum_overtime_question_count": overtime_minimum,
        "overtime_includes_bonuses": overtime_bonuses,
        "total_divisor": score_divisor(&divisor_inputs),
        "answer_types": answer_types
    });
    if use_bonuses {
        output["maximum_bonus_score"] = maximum_bonus_score;
        output["bonus_divisor"] = Value::from(bonus_divisor);
        output["minimum_parts_per_bonus"] = minimum_parts.clone();
        output["maximum_parts_per_bonus"] = Value::from(bonus_parts);
        // A single per-part value is only true for regular bonuses. Omitting
        // it for irregular shapes tells the scorer to take a typed total.
        if minimum_parts_raw.unwrap_or(i64::from(bonus_parts)) == i64::from(bonus_parts) {
            output["points_per_bonus_part"] = Value::from(bonus);
        }
        output["bonuses_bounce_back"] = Value::from(bouncebacks);
    }
    if lightning {
        output["lightning_count_per_team"] = Value::from(lightning_count);
        output["lightning_divisor"] = Value::from(lightning_divisor);
    }
    output
}

fn timed_from_rules(value: Option<&Value>) -> Option<bool> {
    value?.as_object()?.get("timed")?.as_bool()
}

fn score_divisor(values: &[i64]) -> i64 {
    values
        .iter()
        .map(|value| value.abs())
        .filter(|value| *value > 0)
        .fold(0, gcd)
        .max(1)
}

fn gcd(left: i64, right: i64) -> i64 {
    if right == 0 {
        left
    } else {
        gcd(right, left % right)
    }
}

fn i64_field(object: Option<&Map<String, Value>>, key: &str) -> Option<i64> {
    object?.get(key).and_then(Value::as_i64)
}

fn string_field(object: Option<&serde_json::Map<String, Value>>, key: &str) -> Option<String> {
    object?
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn u64_field(object: Option<&serde_json::Map<String, Value>>, key: &str) -> Option<u64> {
    object?.get(key).and_then(Value::as_u64)
}

fn u32_field(object: Option<&serde_json::Map<String, Value>>, key: &str) -> Option<u32> {
    u64_field(object, key).and_then(|value| u32::try_from(value).ok())
}

fn detect_lan_candidates() -> Vec<AdvertisedAddressCandidate> {
    let Ok(interfaces) = if_addrs::get_if_addrs() else {
        return Vec::new();
    };
    let mut candidates = interfaces
        .into_iter()
        .filter_map(|interface| match interface.ip() {
            IpAddr::V4(address) if !address.is_unspecified() && !address.is_loopback() => {
                Some(AdvertisedAddressCandidate {
                    interface_name: interface.name,
                    address: address.to_string(),
                })
            }
            _ => None,
        })
        .collect::<Vec<_>>();
    candidates.sort_by(|left, right| {
        left.address
            .cmp(&right.address)
            .then_with(|| left.interface_name.cmp(&right.interface_name))
    });
    candidates.dedup_by(|left, right| left.address == right.address);
    candidates
}

/// Legacy local-live address discovery. QBTCP uses the conservative candidate flow above so its
/// pairing links never inherit this interface-enumeration heuristic.
pub(crate) fn detect_lan_address() -> Option<String> {
    if_addrs::get_if_addrs().ok().and_then(|interfaces| {
        interfaces
            .into_iter()
            .map(|interface| interface.ip())
            .find_map(|address| match address {
                IpAddr::V4(address) if !address.is_unspecified() && !address.is_loopback() => {
                    Some(address.to_string())
                }
                _ => None,
            })
    })
}

/// Auto-selection is deliberately conservative. An interface enumeration is not a reachability
/// decision, so more than one address requires an operator choice instead of picking a VPN,
/// container bridge, or secondary adapter by accident.
fn select_lan_address<I>(addresses: I) -> Option<Ipv4Addr>
where
    I: IntoIterator<Item = IpAddr>,
{
    let mut candidates = Vec::new();
    for address in addresses {
        let IpAddr::V4(address) = address else {
            continue;
        };
        if address.is_unspecified() || address.is_loopback() {
            continue;
        }
        if !candidates.contains(&address) {
            candidates.push(address);
        }
    }
    if candidates.len() == 1 {
        candidates.first().copied()
    } else {
        None
    }
}

fn select_candidate_address(candidates: &[AdvertisedAddressCandidate]) -> Option<String> {
    let addresses = candidates
        .iter()
        .filter_map(|candidate| candidate.address.parse::<Ipv4Addr>().ok())
        .map(IpAddr::V4)
        .collect::<Vec<_>>();
    select_lan_address(addresses).map(|address| address.to_string())
}

fn refresh_automatic_address(status: &mut ServerStatus) {
    if !status.running {
        return;
    }
    let candidates = detect_lan_candidates();
    status.address_candidates = candidates.clone();
    if status.advertised_address_source.as_deref() == Some("operator") {
        return;
    }
    let address = select_candidate_address(&candidates);
    let changed = status.address != address;
    status.address = address.clone();
    status.address_selection_required = address.is_none() && candidates.len() > 1;
    status.advertised_address_source = address.as_ref().map(|_| "automatic".to_owned());
    if changed {
        if let Some(port) = status.port {
            rebuild_pairing_urls(status, address.as_deref(), port);
        }
        status.message = Some(start_message(
            status.address_selection_required,
            address.is_some(),
        ));
    }
}

fn rebuild_pairing_urls(status: &mut ServerStatus, address: Option<&str>, port: u16) {
    for invitation in &mut status.pairing_invitations {
        invitation.pairing_url =
            pairing_url(address, port, &invitation.pairing_code, &invitation.room_id);
    }
}

fn start_message(address_selection_required: bool, has_address: bool) -> String {
    if has_address {
        "QBTCP server started.".to_owned()
    } else if address_selection_required {
        "QBTCP server started, but multiple local IPv4 addresses were found; choose the scorer LAN before issuing links.".to_owned()
    } else {
        "QBTCP server started, but no usable IPv4 address was found; pairing links are unavailable until one is provided.".to_owned()
    }
}

fn prune_expired_invitations(status: &mut ServerStatus) {
    if !status.running {
        status.pairing_invitations.clear();
        status.pairing_code = None;
        status.pairing_url = None;
        status.expired_pairing_room_ids.clear();
        return;
    }
    let now = OffsetDateTime::now_utc();
    let mut expired = status.expired_pairing_room_ids.clone();
    status.pairing_invitations.retain(|invitation| {
        let active = OffsetDateTime::parse(&invitation.expires_at, &Rfc3339)
            .map(|expires_at| expires_at > now)
            .unwrap_or(false);
        if !active && !expired.contains(&invitation.room_id) {
            expired.push(invitation.room_id.clone());
        }
        active
    });
    expired.sort();
    expired.dedup();
    status.expired_pairing_room_ids = expired;
    let (pairing_code, pairing_url) = legacy_pairing_fields(&status.pairing_invitations);
    status.pairing_code = pairing_code;
    status.pairing_url = pairing_url;
}

fn pairing_url(address: Option<&str>, port: u16, code: &str, room_id: &str) -> Option<String> {
    let address = address?;
    let server = format!("http://{address}:{port}");
    Some(format!(
        "{SCORE_SHEET_URL}#qbtcp-pair?v=1&server={}&code={}&room={}",
        percent_encode(&server),
        percent_encode(code),
        percent_encode(room_id)
    ))
}

fn pairing_invitation(
    address: Option<&str>,
    port: u16,
    invitation: qbtcp_server::PairingInvitation,
) -> RoomPairingInvitation {
    RoomPairingInvitation {
        room_id: invitation.room_id.clone(),
        room_name: invitation.room_name,
        pairing_code: invitation.code.clone(),
        pairing_url: pairing_url(address, port, &invitation.code, &invitation.room_id),
        issued_at: invitation.issued_at,
        expires_at: invitation.expires_at,
        expires_in_seconds: invitation.expires_in.as_secs(),
    }
}

fn legacy_pairing_fields(
    invitations: &[RoomPairingInvitation],
) -> (Option<String>, Option<String>) {
    match invitations {
        [invitation] => (
            Some(invitation.pairing_code.clone()),
            invitation.pairing_url.clone(),
        ),
        _ => (None, None),
    }
}

fn percent_encode(value: &str) -> String {
    value
        .bytes()
        .flat_map(|byte| {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
                vec![byte as char]
            } else {
                format!("%{byte:02X}").chars().collect()
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};

    fn temporary_database_path(name: &str) -> PathBuf {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        std::env::temp_dir().join(format!(
            "qbsheet-qbtcp-{name}-{}-{}.sqlite3",
            std::process::id(),
            NEXT.fetch_add(1, AtomicOrdering::Relaxed)
        ))
    }

    fn cleanup_database(path: &std::path::Path) {
        let _ = std::fs::remove_file(path);
        let _ = std::fs::remove_file(path.with_extension("sqlite3-wal"));
        let _ = std::fs::remove_file(path.with_extension("sqlite3-shm"));
    }

    #[test]
    fn document_rooms_are_converted_without_exposing_credentials() {
        let state = DirectorQbtcpState::from_document(Some(&json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [
                {
                    "id": "room-101",
                    "name": "Room 101",
                    "building": "Main",
                    "directions": "Use the east entrance",
                    "notes": "Internal staffing note",
                    "available": true
                },
                {"id": "room-102", "name": "Room 102", "status": "offline", "available": true}
            ]
        })));

        assert_eq!(state.tournament_name(), "Local Invitational");
        assert_eq!(
            state.enabled_rooms().into_iter().next().map(|room| room.id),
            Some("room-101".to_owned())
        );
        let rooms = <DirectorQbtcpState as QbtcpState>::rooms(&state).expect("rooms");
        assert_eq!(
            rooms[0].description.as_deref(),
            Some("Main · Use the east entrance")
        );
        assert!(!rooms[0]
            .description
            .as_deref()
            .unwrap_or_default()
            .contains("Internal staffing note"));
        assert_eq!(state.paired_room_count(), 0);
    }

    #[test]
    fn stale_session_ids_do_not_block_later_live_session_abandonment() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}],
            "teams": [
                {"id": "team-a", "displayName": "North A"},
                {"id": "team-b", "displayName": "South B"}
            ],
            "rounds": [{"id": "round-1", "name": "Round 1", "number": 1, "revision": 1}],
            "scheduledGames": [{
                "id": "scheduled-1",
                "roundId": "round-1",
                "roomId": "room-101",
                "leftTeamId": "team-a",
                "rightTeamId": "team-b",
                "bye": false,
                "status": "released",
                "assignmentRevision": 1
            }]
        });
        let state = Arc::new(DirectorQbtcpState::from_document(Some(&document)));
        let server = Arc::new(
            QbtcpServer::new(Arc::clone(&state), QbtcpConfig::default())
                .expect("QBTCP server is configured"),
        );
        let invitation = server
            .issue_pairing("room-101")
            .expect("pairing invitation");
        let paired = server
            .pair(&invitation.code, Some("room-101"), "test")
            .expect("room pairing");
        let session = server
            .open_session(Some(&paired.token), "scheduled-1", Some("device-1"))
            .expect("live session");

        let runtime = ServerRuntime::default();
        runtime.inner.lock().expect("runtime lock").server = Some(Arc::clone(&server));

        runtime
            .abandon_sessions(&["stale-session".to_owned(), session.session_id.clone()])
            .expect("a stale mirror is an idempotent cleanup success");

        let sessions = state.snapshot().expect("session snapshot").sessions;
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].session_id, session.session_id);
        assert_eq!(sessions[0].status, qbtcp_server::SessionStatus::Abandoned);
    }

    #[test]
    fn disabling_a_room_removes_its_operational_session_snapshot() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));
        <DirectorQbtcpState as QbtcpState>::record_session_event(
            &state,
            SessionEvent::Opened {
                session_id: "session-1".to_owned(),
                room_id: "room-101".to_owned(),
                match_id: "match-1".to_owned(),
            },
        )
        .expect("session is recorded");
        assert_eq!(state.snapshot().expect("snapshot").sessions.len(), 1);

        let mut disabled = document;
        disabled["rooms"][0]["available"] = json!(false);
        state.refresh_from_document(Some(&disabled));

        assert!(state.snapshot().expect("snapshot").sessions.is_empty());
    }

    #[test]
    fn replacing_an_assignment_keeps_terminal_session_snapshot_for_an_enabled_room() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}],
            "teams": [
                {"id": "team-a", "displayName": "North A"},
                {"id": "team-b", "displayName": "South B"}
            ],
            "rounds": [{"id": "round-1", "name": "Round 1", "number": 1, "revision": 1}],
            "scheduledGames": [{
                "id": "scheduled-1",
                "roundId": "round-1",
                "roomId": "room-101",
                "leftTeamId": "team-a",
                "rightTeamId": "team-b",
                "bye": false,
                "status": "released",
                "assignmentRevision": 1
            }]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));
        <DirectorQbtcpState as QbtcpState>::record_session_event(
            &state,
            SessionEvent::Opened {
                session_id: "session-1".to_owned(),
                room_id: "room-101".to_owned(),
                match_id: "scheduled-1".to_owned(),
            },
        )
        .expect("session is recorded");
        <DirectorQbtcpState as QbtcpState>::record_session_event(
            &state,
            SessionEvent::ResultRetained {
                session_id: "session-1".to_owned(),
                result_id: "result-1".to_owned(),
                review_required: true,
            },
        )
        .expect("terminal result is recorded");

        let mut replacement = document.clone();
        replacement["scheduledGames"][0]["id"] = json!("scheduled-2");
        state.refresh_from_document(Some(&replacement));

        let sessions = state.snapshot().expect("snapshot").sessions;
        assert_eq!(sessions.len(), 1);
        assert_eq!(
            sessions[0].status,
            qbtcp_server::SessionStatus::FinalReceived
        );
    }

    #[test]
    fn a_scorer_who_pairs_between_polls_is_reported_before_a_room_move_clears_them() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [
                {"id": "room-101", "name": "Room 101", "available": true},
                {"id": "room-102", "name": "Room 102", "available": true}
            ],
            "teams": [
                {"id": "team-a", "displayName": "North A"},
                {"id": "team-b", "displayName": "South B"}
            ],
            "rounds": [{"id": "round-1", "name": "Round 1", "number": 1, "revision": 1}],
            "scheduledGames": [{
                "id": "scheduled-1",
                "roundId": "round-1",
                "roomId": "room-101",
                "leftTeamId": "team-a",
                "rightTeamId": "team-b",
                "bye": false,
                "status": "released",
                "assignmentRevision": 1
            }]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));
        let rooms = HashSet::from(["room-101".to_owned(), "room-102".to_owned()]);
        assert!(state
            .rooms_with_live_scorers(&rooms)
            .expect("live room state is readable")
            .is_empty());

        // The window the Director document cannot see: a scorer pairs after the last poll, so
        // schedule validation still believes Room 101 is empty.
        <DirectorQbtcpState as QbtcpState>::record_presence(
            &state,
            PresenceRecord {
                room_id: "room-101".to_owned(),
                room_name: "Room 101".to_owned(),
                device_id: "device-1".to_owned(),
                operator_name: Some("Scorer".to_owned()),
                update: Default::default(),
                observed_at: "2026-01-01T00:00:00Z".to_owned(),
            },
        )
        .expect("presence is recorded");

        assert_eq!(
            state
                .rooms_with_live_scorers(&rooms)
                .expect("live room state is readable"),
            vec!["room-101".to_owned()]
        );

        // Without that report the move is permitted, and the reassignment silently drops the
        // scorer: this is what the caller is now able to refuse.
        let mut moved = document.clone();
        moved["scheduledGames"][0]["roomId"] = json!("room-102");
        moved["scheduledGames"][0]["assignmentRevision"] = json!(2);
        state.refresh_from_document(Some(&moved));
        assert!(state
            .rooms_with_live_scorers(&rooms)
            .expect("live room state is readable")
            .is_empty());
    }

    #[test]
    fn an_open_session_and_its_progress_keep_a_room_reported_as_live() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));
        let rooms = HashSet::from(["room-101".to_owned()]);

        <DirectorQbtcpState as QbtcpState>::record_session_event(
            &state,
            SessionEvent::Opened {
                session_id: "session-1".to_owned(),
                room_id: "room-101".to_owned(),
                match_id: "scheduled-1".to_owned(),
            },
        )
        .expect("session is recorded");
        <DirectorQbtcpState as QbtcpState>::record_progress(
            &state,
            ProgressRecord {
                session_id: "session-1".to_owned(),
                room_id: "room-101".to_owned(),
                sequence: 1,
                match_state: json!({"tossup": 1}),
                received_at: "2026-01-01T00:00:00Z".to_owned(),
            },
        )
        .expect("progress is recorded");
        assert_eq!(
            state
                .rooms_with_live_scorers(&rooms)
                .expect("live room state is readable"),
            vec!["room-101".to_owned()]
        );

        // A retained result ends the session and clears its progress. The session snapshot survives
        // a reassignment, so it must not hold the room open forever; only tracking that releases
        // itself counts as live.
        <DirectorQbtcpState as QbtcpState>::record_session_event(
            &state,
            SessionEvent::ResultRetained {
                session_id: "session-1".to_owned(),
                result_id: "result-1".to_owned(),
                review_required: false,
            },
        )
        .expect("terminal result is recorded");
        assert!(state
            .rooms_with_live_scorers(&rooms)
            .expect("live room state is readable")
            .is_empty());
    }

    #[test]
    fn a_room_nobody_asked_about_is_never_reported_as_live() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [
                {"id": "room-101", "name": "Room 101", "available": true},
                {"id": "room-102", "name": "Room 102", "available": true}
            ]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));
        <DirectorQbtcpState as QbtcpState>::record_session_event(
            &state,
            SessionEvent::Opened {
                session_id: "session-1".to_owned(),
                room_id: "room-101".to_owned(),
                match_id: "scheduled-1".to_owned(),
            },
        )
        .expect("session is recorded");

        assert!(state
            .rooms_with_live_scorers(&HashSet::from(["room-102".to_owned()]))
            .expect("live room state is readable")
            .is_empty());
        assert!(state
            .rooms_with_live_scorers(&HashSet::new())
            .expect("live room state is readable")
            .is_empty());
    }

    #[test]
    fn unreadable_live_tracking_fails_closed() {
        let state = DirectorQbtcpState::from_document(None);
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _guard = state.presence.lock().expect("presence lock");
            panic!("poison live presence state");
        }));

        assert!(matches!(
            state.rooms_with_live_scorers(&HashSet::from(["room-101".to_owned()])),
            Err(ServerError::Unavailable)
        ));
    }

    #[test]
    fn released_games_with_qbj_are_projected_to_their_rooms() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rules": {"timed": true},
            "rooms": [
                {"id": "room-101", "name": "Room 101", "available": true},
                {"id": "room-102", "name": "Room 102", "available": true},
                {"id": "room-103", "name": "Room 103", "available": true}
            ],
            "teams": [
                {"id": "team-a", "displayName": "North A"},
                {"id": "team-b", "displayName": "South B"},
                {"id": "team-c", "displayName": "East C"},
                {"id": "team-d", "displayName": "West D"}
            ],
            "rounds": [{"id": "round-1", "name": "Round 1", "number": 1, "revision": 4}],
            "scheduledGames": [
                {
                    "id": "scheduled-1",
                    "roundId": "round-1",
                    "roomId": "room-101",
                    "leftTeamId": "team-a",
                    "rightTeamId": "team-b",
                    "bye": false,
                    "status": "released",
                    "assignmentRevision": 3
                },
                {
                    "id": "scheduled-2",
                    "roundId": "round-1",
                    "roomId": "room-102",
                    "leftTeamId": "team-c",
                    "rightTeamId": "team-d",
                    "bye": false,
                    "status": "released",
                    "assignmentRevision": 1
                }
            ],
            "games": [{
                "id": "game-1",
                "scheduledGameId": "scheduled-1",
                "status": "scheduled",
                "rawQbj": {
                    "version": "2.1.1",
                    "objects": [
                        {"type": "Tournament", "id": "t-1"},
                        {"type": "Match", "id": "match-1", "teams": []}
                    ]
                }
            }]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));

        let assigned = <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-101")
            .expect("room assignment is available");
        match assigned {
            AssignmentState::Assigned(assignment) => {
                assert_eq!(assignment.match_id, "match-1");
                assert_eq!(assignment.round_number, 1);
                assert_eq!(assignment.round_name.as_deref(), Some("Round 1"));
                assert_eq!(assignment.left_team.as_deref(), Some("North A"));
                assert_eq!(assignment.right_team.as_deref(), Some("South B"));
                assert_eq!(assignment.meta.round_revision, Some(4));
                assert_eq!(assignment.meta.assignment_revision, Some(3));
            }
            AssignmentState::None(_)
            | AssignmentState::Blocked { .. }
            | AssignmentState::Held { .. } => {
                panic!("released QBJ game should be assigned")
            }
        }

        let generated = <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-102")
            .expect("Director-created games receive a QBJ assignment");
        match generated {
            AssignmentState::Assigned(assignment) => {
                assert_eq!(assignment.match_id, "scheduled-2");
                assert_eq!(assignment.left_team.as_deref(), Some("East C"));
                assert_eq!(assignment.right_team.as_deref(), Some("West D"));
                assert_eq!(assignment.qbj["version"], json!("2.1.1"));
                let objects = assignment.qbj["objects"]
                    .as_array()
                    .expect("serialized QBJ objects");
                assert!(objects
                    .iter()
                    .any(|object| object["type"] == json!("ScoringRules")));
                assert!(objects.iter().any(|object| object["type"] == json!("Team")));
                assert_eq!(
                    objects
                        .iter()
                        .find(|object| object["type"] == json!("Match"))
                        .and_then(|object| object["_qbtcp"]["scorekeeper"]["timed"].as_bool()),
                    Some(true)
                );
            }
            AssignmentState::None(_)
            | AssignmentState::Blocked { .. }
            | AssignmentState::Held { .. } => {
                panic!("released Director game should be assigned")
            }
        }

        let mut moved = document.clone();
        moved["scheduledGames"][0]["roomId"] = json!("room-103");
        moved["scheduledGames"][0]["assignmentRevision"] = json!(4);
        state.refresh_from_document(Some(&moved));
        assert!(matches!(
            <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-101"),
            Ok(AssignmentState::None(_))
        ));
        match <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-103")
            .expect("moved assignment is available")
        {
            AssignmentState::Assigned(assignment) => {
                assert_eq!(assignment.match_id, "match-1");
                assert_eq!(assignment.meta.assignment_revision, Some(4));
            }
            AssignmentState::None(_)
            | AssignmentState::Blocked { .. }
            | AssignmentState::Held { .. } => {
                panic!("moved released QBJ game should be assigned to the new room")
            }
        }

        let mut updated = document.clone();
        updated["scheduledGames"][0]["status"] = json!("scheduled");
        state.refresh_from_document(Some(&updated));
        let cleared = <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-101")
            .expect("room remains available after refresh");
        assert!(matches!(cleared, AssignmentState::None(_)));
        assert!(matches!(
            <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-102"),
            Ok(AssignmentState::Assigned(_))
        ));

        let mut untimed_document = document.clone();
        untimed_document["rules"]["timed"] = json!(false);
        let untimed_state = DirectorQbtcpState::from_document(Some(&untimed_document));
        let untimed = <DirectorQbtcpState as QbtcpState>::assignment(&untimed_state, "room-102")
            .expect("untimed assignment");
        assert_eq!(
            assignment_match_object(&untimed)
                .and_then(|object| object["_qbtcp"]["scorekeeper"]["timed"].as_bool()),
            Some(false)
        );

        let mut nested_rules_document = document.clone();
        nested_rules_document
            .as_object_mut()
            .expect("object document")
            .remove("rules");
        nested_rules_document["tournament"]["rules"] = json!({
            "tossupValue": 7,
            "powerValue": 15,
            "negValue": -5,
            "timed": true
        });
        let nested_rules_state = DirectorQbtcpState::from_document(Some(&nested_rules_document));
        let nested_rules =
            <DirectorQbtcpState as QbtcpState>::assignment(&nested_rules_state, "room-102")
                .expect("nested rules assignment");
        let nested_match = assignment_match_object(&nested_rules).expect("nested match object");
        assert_eq!(nested_match["_qbtcp"]["scorekeeper"]["timed"], json!(true));
        let nested_scoring = match &nested_rules {
            AssignmentState::Assigned(assignment) => {
                assignment.qbj["objects"].as_array().and_then(|objects| {
                    objects
                        .iter()
                        .find(|object| object["type"] == json!("ScoringRules"))
                })
            }
            AssignmentState::None(_)
            | AssignmentState::Blocked { .. }
            | AssignmentState::Held { .. } => None,
        };
        assert_eq!(
            nested_scoring.and_then(|rules| rules["answer_types"][1]["value"].as_i64()),
            Some(7)
        );

        let mut unknown_document = document.clone();
        unknown_document
            .as_object_mut()
            .expect("object document")
            .remove("rules");
        let unknown_state = DirectorQbtcpState::from_document(Some(&unknown_document));
        let unknown = <DirectorQbtcpState as QbtcpState>::assignment(&unknown_state, "room-102")
            .expect("unknown assignment");
        let unknown_match = assignment_match_object(&unknown).expect("match object");
        assert!(unknown_match["_qbtcp"].get("scorekeeper").is_none());
    }

    #[test]
    fn retired_packet_blocks_native_room_projection() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}],
            "teams": [
                {"id": "team-a", "displayName": "North A"},
                {"id": "team-b", "displayName": "South B"}
            ],
            "packets": [{"id": "packet-6", "name": "Packet 6", "retired": true}],
            "rounds": [{"id": "round-1", "name": "Round 1", "number": 1, "packetId": "packet-6"}],
            "scheduledGames": [{
                "id": "scheduled-1",
                "roundId": "round-1",
                "roomId": "room-101",
                "leftTeamId": "team-a",
                "rightTeamId": "team-b",
                "bye": false,
                "status": "released"
            }]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));
        match <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-101")
            .expect("room projection is available")
        {
            AssignmentState::Blocked {
                reason, message, ..
            } => {
                assert_eq!(reason, RETIRED_PACKET_REASON);
                assert_eq!(message, RETIRED_PACKET_MESSAGE);
            }
            AssignmentState::Assigned(_)
            | AssignmentState::None(_)
            | AssignmentState::Held { .. } => {
                panic!("retired packet must not be projected to a scorer")
            }
        }
    }

    #[test]
    fn duplicate_released_assignments_are_blocked_during_initial_projection() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}],
            "teams": [
                {"id": "team-a", "displayName": "North A"},
                {"id": "team-b", "displayName": "South B"},
                {"id": "team-c", "displayName": "East C"},
                {"id": "team-d", "displayName": "West D"}
            ],
            "rounds": [{"id": "round-1", "name": "Round 1", "number": 1, "revision": 1}],
            "scheduledGames": [
                {
                    "id": "scheduled-1",
                    "roundId": "round-1",
                    "roomId": "room-101",
                    "leftTeamId": "team-a",
                    "rightTeamId": "team-b",
                    "bye": false,
                    "status": "released"
                },
                {
                    "id": "scheduled-2",
                    "roundId": "round-1",
                    "roomId": "room-101",
                    "leftTeamId": "team-c",
                    "rightTeamId": "team-d",
                    "bye": false,
                    "status": "live"
                }
            ]
        });

        let state = DirectorQbtcpState::from_document(Some(&document));
        let assignment = <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-101")
            .expect("room assignment is available");
        match assignment {
            AssignmentState::Blocked {
                reason, message, ..
            } => {
                assert_eq!(reason, DUPLICATE_ASSIGNMENT_REASON);
                assert_eq!(message, DUPLICATE_ASSIGNMENT_MESSAGE);
            }
            AssignmentState::Assigned(_)
            | AssignmentState::None(_)
            | AssignmentState::Held { .. } => {
                panic!("duplicate active assignments must be blocked")
            }
        }
    }

    #[test]
    fn submitted_result_blocks_native_room_projection_until_director_review() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}],
            "teams": [
                {"id": "team-a", "displayName": "North A"},
                {"id": "team-b", "displayName": "South B"}
            ],
            "rounds": [{"id": "round-1", "name": "Round 1", "number": 1, "revision": 1}],
            "scheduledGames": [{
                "id": "scheduled-1",
                "roundId": "round-1",
                "roomId": "room-101",
                "leftTeamId": "team-a",
                "rightTeamId": "team-b",
                "bye": false,
                "status": "submitted"
            }]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));
        match <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-101")
            .expect("room projection is available")
        {
            AssignmentState::Blocked {
                reason, message, ..
            } => {
                assert_eq!(reason, UNRESOLVED_RESULT_REASON);
                assert_eq!(message, UNRESOLVED_RESULT_MESSAGE);
            }
            AssignmentState::Assigned(_)
            | AssignmentState::None(_)
            | AssignmentState::Held { .. } => {
                panic!("submitted result must block a new native assignment")
            }
        }
    }

    #[test]
    fn accepted_game_with_pending_review_still_blocks_native_room_projection() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}],
            "teams": [
                {"id": "team-a", "displayName": "North A"},
                {"id": "team-b", "displayName": "South B"}
            ],
            "rounds": [{"id": "round-1", "name": "Round 1", "number": 1, "revision": 1}],
            "scheduledGames": [{
                "id": "scheduled-1",
                "roundId": "round-1",
                "roomId": "room-101",
                "leftTeamId": "team-a",
                "rightTeamId": "team-b",
                "bye": false,
                "status": "accepted"
            }],
            "games": [{
                "id": "game-1",
                "scheduledGameId": "scheduled-1",
                "status": "accepted"
            }],
            "submissions": [{
                "id": "submission-1",
                "gameId": "game-1",
                "status": "review"
            }]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));
        assert!(matches!(
            <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-101"),
            Ok(AssignmentState::Blocked { reason, .. }) if reason == UNRESOLVED_RESULT_REASON
        ));
    }

    #[test]
    fn refresh_clears_duplicate_assignment_block_when_one_assignment_remains() {
        let document = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}],
            "teams": [
                {"id": "team-a", "displayName": "North A"},
                {"id": "team-b", "displayName": "South B"},
                {"id": "team-c", "displayName": "East C"},
                {"id": "team-d", "displayName": "West D"}
            ],
            "rounds": [{"id": "round-1", "name": "Round 1", "number": 1, "revision": 1}],
            "scheduledGames": [{
                "id": "scheduled-1",
                "roundId": "round-1",
                "roomId": "room-101",
                "leftTeamId": "team-a",
                "rightTeamId": "team-b",
                "bye": false,
                "status": "released"
            }]
        });
        let state = DirectorQbtcpState::from_document(Some(&document));

        let mut duplicate = document.clone();
        duplicate["scheduledGames"]
            .as_array_mut()
            .expect("scheduled games")
            .push(json!({
                "id": "scheduled-2",
                "roundId": "round-1",
                "roomId": "room-101",
                "leftTeamId": "team-c",
                "rightTeamId": "team-d",
                "bye": false,
                "status": "live"
            }));
        state.refresh_from_document(Some(&duplicate));
        assert!(matches!(
            <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-101")
                .expect("blocked room assignment"),
            AssignmentState::Blocked { .. }
        ));

        state.refresh_from_document(Some(&document));
        match <DirectorQbtcpState as QbtcpState>::assignment(&state, "room-101")
            .expect("restored room assignment")
        {
            AssignmentState::Assigned(assignment) => {
                assert_eq!(assignment.match_id, "scheduled-1");
            }
            AssignmentState::None(_)
            | AssignmentState::Blocked { .. }
            | AssignmentState::Held { .. } => {
                panic!("a valid single assignment must clear the duplicate block")
            }
        }
    }

    fn assignment_match_object(assignment: &AssignmentState) -> Option<&Value> {
        let AssignmentState::Assigned(assignment) = assignment else {
            return None;
        };
        assignment.qbj["objects"]
            .as_array()?
            .iter()
            .find(|object| object["type"] == json!("Match"))
    }

    #[test]
    fn pairing_url_keeps_the_code_in_the_fragment() {
        let url = pairing_url(Some("192.168.1.20"), 8787, "12345678", "room/101")
            .expect("a LAN address produces a pairing URL");

        assert!(url.starts_with("https://qbsheet.com/#qbtcp-pair?"));
        assert!(url.contains("code=12345678"));
        assert!(url.contains("room=room%2F101"));
        assert!(!url[..url.find('#').expect("fragment")].contains("12345678"));
    }

    #[test]
    fn lan_address_selection_requires_one_unambiguous_non_loopback_ipv4() {
        let selected = select_lan_address([
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            IpAddr::V6(std::net::Ipv6Addr::LOCALHOST),
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10)),
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 20)),
        ]);
        assert_eq!(selected, None);
        assert_eq!(
            select_lan_address([IpAddr::V4(Ipv4Addr::new(192, 168, 1, 20))]),
            Some(Ipv4Addr::new(192, 168, 1, 20))
        );
        assert_eq!(select_lan_address([IpAddr::V4(Ipv4Addr::LOCALHOST)]), None);
        assert!(pairing_url(None, 8787, "12345678", "room/101").is_none());
    }

    #[test]
    fn vpn_first_and_physical_lan_are_actionably_ambiguous() {
        let candidates = vec![
            AdvertisedAddressCandidate {
                interface_name: "utun0".to_owned(),
                address: "10.8.0.2".to_owned(),
            },
            AdvertisedAddressCandidate {
                interface_name: "en0".to_owned(),
                address: "192.168.1.54".to_owned(),
            },
        ];
        assert_eq!(select_candidate_address(&candidates), None);
        assert_eq!(
            select_candidate_address(&candidates[1..2]),
            Some("192.168.1.54".to_owned())
        );
        assert!(pairing_url(None, 8787, "12345678", "room-101").is_none());
        assert!(
            pairing_url(Some("192.168.1.54"), 8787, "12345678", "room-101")
                .expect("operator-selected host")
                .contains("192.168.1.54")
        );
    }

    #[test]
    fn expired_invitation_is_pruned_but_reissue_can_restore_the_room() {
        let mut status = ServerStatus {
            running: true,
            pairing_invitations: vec![RoomPairingInvitation {
                room_id: "room-101".to_owned(),
                room_name: "Room 101".to_owned(),
                pairing_code: "12345678".to_owned(),
                pairing_url: Some("https://qbsheet.com/old".to_owned()),
                issued_at: "2026-09-09T11:00:00Z".to_owned(),
                expires_at: "2026-09-09T11:01:00Z".to_owned(),
                expires_in_seconds: 60,
            }],
            pairing_code: Some("12345678".to_owned()),
            pairing_url: Some("https://qbsheet.com/old".to_owned()),
            ..ServerStatus::default()
        };
        prune_expired_invitations(&mut status);
        assert!(status.pairing_invitations.is_empty());
        assert_eq!(status.pairing_code, None);
        assert_eq!(status.pairing_url, None);
        assert_eq!(status.expired_pairing_room_ids, vec!["room-101"]);

        status.pairing_invitations.push(RoomPairingInvitation {
            room_id: "room-101".to_owned(),
            room_name: "Room 101".to_owned(),
            pairing_code: "87654321".to_owned(),
            pairing_url: Some("https://qbsheet.com/new".to_owned()),
            issued_at: "2999-09-09T11:00:00Z".to_owned(),
            expires_at: "2999-09-09T11:01:00Z".to_owned(),
            expires_in_seconds: 60,
        });
        status
            .expired_pairing_room_ids
            .retain(|room_id| room_id != "room-101");
        prune_expired_invitations(&mut status);
        assert_eq!(status.pairing_invitations.len(), 1);
        assert!(status.expired_pairing_room_ids.is_empty());
    }

    #[tokio::test(flavor = "current_thread")]
    async fn server_lifecycle_binds_a_real_listener_and_stops() {
        let runtime = ServerRuntime::default();
        let status = runtime
            .start_on_port(
                Some(json!({
                    "tournament": {"id": "t-1", "name": "Live test"},
                    "rooms": [{"id": "room-101", "name": "Room 101", "available": true}]
                })),
                0,
            )
            .await
            .expect("server starts");

        assert!(status.running);
        assert_eq!(status.protocol.as_deref(), Some("QBTCP v1"));
        assert!(status.port.is_some_and(|port| port > 0));
        assert!(status.pairing_code.is_some());
        assert_eq!(status.pairing_url.is_some(), status.address.is_some());
        if let Some(address) = status.address.as_deref() {
            assert_ne!(address, "127.0.0.1");
        }

        let stopped = runtime.stop();
        assert!(!stopped.running);
        assert_eq!(stopped.message.as_deref(), Some("QBTCP server stopped."));
    }

    /// #745 lifecycle: startup acquires sleep protection exactly once, a
    /// duplicate start acquires nothing more, and stop releases it so a
    /// restart can acquire a fresh guard.
    #[tokio::test(flavor = "current_thread")]
    async fn sleep_protection_follows_the_server_lifetime() {
        use crate::sleep::test_support::FakeSleepLauncher;

        let launcher = Arc::new(FakeSleepLauncher::succeeding());
        let runtime =
            ServerRuntime::with_sleep_launcher(Arc::clone(&launcher) as Arc<dyn SleepLauncher>);
        let document = || {
            Some(json!({
                "tournament": {"id": "t-1", "name": "Sleep test"},
                "rooms": [{"id": "room-101", "name": "Room 101", "available": true}]
            }))
        };

        let status = runtime
            .start_on_port(document(), 0)
            .await
            .expect("server starts");
        assert!(status.running);
        assert!(status.sleep_prevention.active);
        assert_eq!(status.sleep_prevention.warning, None);
        assert_eq!(launcher.acquired(), 1);

        let duplicate = runtime
            .start_on_port(document(), 0)
            .await
            .expect("duplicate start is tolerated");
        assert!(duplicate.running);
        assert_eq!(launcher.acquired(), 1);
        assert!(runtime.status().sleep_prevention.active);

        let stopped = runtime.stop();
        assert!(!stopped.running);
        assert!(!stopped.sleep_prevention.active);
        assert_eq!(launcher.acquired(), 1);

        let restarted = runtime
            .start_on_port(document(), 0)
            .await
            .expect("restart starts");
        assert!(restarted.sleep_prevention.active);
        assert_eq!(launcher.acquired(), 2);
        runtime.stop();
        assert!(!runtime.status().sleep_prevention.active);
    }

    /// #745 failure handling: when keep-awake acquisition fails, QBTCP stays
    /// usable and status carries the manual-workaround warning instead of
    /// claiming protection.
    #[tokio::test(flavor = "current_thread")]
    async fn sleep_acquisition_failure_warns_without_blocking_service() {
        use crate::sleep::test_support::FakeSleepLauncher;

        let launcher = Arc::new(FakeSleepLauncher::failing(usize::MAX));
        let runtime =
            ServerRuntime::with_sleep_launcher(Arc::clone(&launcher) as Arc<dyn SleepLauncher>);

        let status = runtime
            .start_on_port(
                Some(json!({
                    "tournament": {"id": "t-1", "name": "Sleep warning test"},
                    "rooms": [{"id": "room-101", "name": "Room 101", "available": true}]
                })),
                0,
            )
            .await
            .expect("server starts without sleep protection");
        assert!(status.running);
        assert!(!status.sleep_prevention.active);
        assert!(status
            .sleep_prevention
            .warning
            .as_deref()
            .is_some_and(|warning| warning.contains("Disable automatic sleep")));

        let stopped = runtime.stop();
        assert!(!stopped.running);
        assert_eq!(stopped.sleep_prevention.warning, None);
    }

    /// #745 failure handling: a start that fails before the guard exists
    /// (occupied port) must not acquire anything or report protection.
    #[tokio::test(flavor = "current_thread")]
    async fn failed_start_acquires_no_sleep_protection() {
        use crate::sleep::test_support::FakeSleepLauncher;

        // Hold the wildcard address: the server binds 0.0.0.0, and BSD
        // stacks allow a wildcard bind alongside a loopback-only hold.
        let held = std::net::TcpListener::bind("0.0.0.0:0").expect("occupy a port");
        let port = held.local_addr().expect("port").port();
        let launcher = Arc::new(FakeSleepLauncher::succeeding());
        let runtime =
            ServerRuntime::with_sleep_launcher(Arc::clone(&launcher) as Arc<dyn SleepLauncher>);

        assert!(runtime.start_on_port(None, port).await.is_err());
        assert_eq!(launcher.acquired(), 0);
        let status = runtime.status();
        assert!(!status.running);
        assert!(!status.sleep_prevention.active);
    }

    /// #745 task exit: killing the serve task without stop() must not leave
    /// protection reported once status is observed again.
    #[tokio::test(flavor = "current_thread")]
    async fn unexpected_task_exit_clears_reported_sleep_protection() {
        use crate::sleep::test_support::FakeSleepLauncher;

        let launcher = Arc::new(FakeSleepLauncher::succeeding());
        let runtime =
            ServerRuntime::with_sleep_launcher(Arc::clone(&launcher) as Arc<dyn SleepLauncher>);
        let status = runtime
            .start_on_port(
                Some(json!({
                    "tournament": {"id": "t-1", "name": "Task exit test"},
                    "rooms": [{"id": "room-101", "name": "Room 101", "available": true}]
                })),
                0,
            )
            .await
            .expect("server starts");
        assert!(status.sleep_prevention.active);

        // Abort through the stored handle without stop(): the task dies
        // without running any shutdown epilogue, like a real crash.
        runtime
            .inner
            .lock()
            .expect("runtime lock")
            .task
            .as_ref()
            .expect("serve task")
            .abort();
        let mut status = runtime.status();
        for _ in 0..100 {
            if !status.running {
                break;
            }
            // The task runs on Tauri's own threads, so it needs real time and not only a turn here.
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            status = runtime.status();
        }
        assert!(!status.running);
        assert!(!status.sleep_prevention.active);
        runtime.stop();
    }

    /// #745 scope: a Director runtime that never started QBTCP holds no
    /// sleep assertion and reports none.
    #[test]
    fn idle_runtime_reports_no_sleep_protection() {
        use crate::sleep::test_support::FakeSleepLauncher;

        let launcher = Arc::new(FakeSleepLauncher::succeeding());
        let runtime = ServerRuntime::with_sleep_launcher(launcher);
        let status = runtime.status();
        assert!(!status.running);
        assert!(!status.sleep_prevention.active);
        assert_eq!(status.sleep_prevention.warning, None);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn server_status_exposes_independent_pairing_invitations_per_room() {
        let runtime = ServerRuntime::default();
        let status = runtime
            .start_on_port(
                Some(json!({
                    "tournament": {"id": "t-1", "name": "Multi-room test"},
                    "rooms": [
                        {"id": "room-101", "name": "Room 101", "available": true},
                        {"id": "room-102", "name": "Room 102", "available": true}
                    ]
                })),
                0,
            )
            .await
            .expect("server starts");

        assert_eq!(status.pairing_invitations.len(), 2);
        assert!(status.pairing_code.is_none());
        assert!(status.pairing_url.is_none());
        assert_eq!(
            status
                .pairing_invitations
                .iter()
                .map(|invitation| invitation.room_id.as_str())
                .collect::<Vec<_>>(),
            vec!["room-101", "room-102"]
        );
        assert!(status.pairing_invitations.iter().all(|invitation| {
            invitation
                .pairing_url
                .as_deref()
                .is_none_or(|url| url.contains("room="))
        }));

        let mut disabled = json!({
            "tournament": {"id": "t-1", "name": "Multi-room test"},
            "rooms": [
                {"id": "room-101", "name": "Room 101", "available": true},
                {"id": "room-102", "name": "Room 102", "available": false}
            ]
        });
        runtime.refresh_state(Some(&disabled));
        assert_eq!(runtime.status().pairing_invitations.len(), 1);
        assert!(runtime.issue_pairing("room-102").is_err());

        disabled["rooms"][1]["available"] = json!(true);
        runtime.refresh_state(Some(&disabled));
        let replacement = runtime.issue_pairing("room-102").expect("room pairing");
        assert_eq!(replacement.room_id, "room-102");
        assert_eq!(runtime.status().pairing_invitations.len(), 2);
        runtime.stop();
    }

    #[tokio::test(flavor = "current_thread")]
    async fn encrypted_room_authority_survives_runtime_recreation_until_explicit_reset() {
        let path = temporary_database_path("restart-authority");
        let store = Arc::new(crate::store::DirectorStore::open(path.clone()).expect("store opens"));
        let document = json!({
            "tournament": {"id": "t-restart", "name": "Restart test"},
            "rooms": [{"id": "room-101", "name": "Room 101", "available": true}]
        });
        let key = [37_u8; 32];
        let first = ServerRuntime::with_key(key);
        let status = first
            .start_with_store_on_port(Some(document.clone()), store.clone(), 0)
            .await
            .expect("first server starts");
        let port = status.port.expect("port");
        let code = status.pairing_invitations[0].pairing_code.clone();
        let paired_response = reqwest::Client::new()
            .post(format!("http://127.0.0.1:{port}/qbtcp/v1/pair"))
            .header("content-type", "application/json")
            .body(json!({"code": code, "room_id": "room-101"}).to_string())
            .send()
            .await
            .expect("pair request")
            .error_for_status()
            .expect("pair succeeds");
        let paired = serde_json::from_slice::<Value>(
            &paired_response.bytes().await.expect("pair response bytes"),
        )
        .expect("pair response");
        let token = paired["token"].as_str().expect("room token").to_owned();
        first.stop();

        let encrypted = store
            .load_qbtcp_credentials("t-restart")
            .expect("vault reads")
            .expect("vault exists");
        assert!(!String::from_utf8_lossy(&encrypted).contains(&token));

        let second = ServerRuntime::with_key(key);
        let status = second
            .start_with_store_on_port(Some(document.clone()), store.clone(), 0)
            .await
            .expect("second server starts");
        let restored = reqwest::Client::new()
            .get(format!(
                "http://127.0.0.1:{}/qbtcp/v1/assignment/status",
                status.port.expect("port")
            ))
            .header(qbtcp_server::ROOM_TOKEN_HEADER, &token)
            .send()
            .await
            .expect("restored credential request");
        assert_eq!(restored.status(), reqwest::StatusCode::OK);
        second.stop();
        second
            .forget_persisted_credentials(Some(&document), &store)
            .expect("explicit reset");

        let third = ServerRuntime::with_key(key);
        let status = third
            .start_with_store_on_port(Some(document), store.clone(), 0)
            .await
            .expect("third server starts");
        let revoked = reqwest::Client::new()
            .get(format!(
                "http://127.0.0.1:{}/qbtcp/v1/assignment/status",
                status.port.expect("port")
            ))
            .header(qbtcp_server::ROOM_TOKEN_HEADER, token)
            .send()
            .await
            .expect("revoked credential request");
        assert_eq!(revoked.status(), reqwest::StatusCode::UNAUTHORIZED);
        third.stop();
        drop(store);
        cleanup_database(&path);
    }

    #[test]
    fn generated_assignment_prefers_pinned_definition_snapshot_rules() {
        let root = json!({
            "tournament": {
                "id": "t-1",
                "name": "Local Invitational",
                "rules": {"tossupValue": 10, "tossupCount": 20, "bonusParts": 3}
            },
            "teams": [
                {"id": "team-a", "name": "A"},
                {"id": "team-b", "name": "B"}
            ],
            "gameDefinitions": [
                {
                    "id": "def-1",
                    "scheduledGameId": "scheduled-1",
                    "revision": 1,
                    "digest": "digest-one",
                    "rules": {"tossupValue": 10, "tossupCount": 24, "bonusParts": 3}
                },
                {
                    "id": "def-2",
                    "scheduledGameId": "scheduled-1",
                    "revision": 2,
                    "supersededById": "def-3",
                    "rules": {"tossupValue": 10, "tossupCount": 25, "bonusParts": 3}
                }
            ]
        });
        let root_map = root.as_object().expect("root object");
        let scheduled = json!({
            "id": "scheduled-1",
            "leftTeamId": "team-a",
            "rightTeamId": "team-b",
            "definitionSnapshotId": "def-1"
        });
        let round = json!({"id": "round-1", "name": "Round 1", "number": 1, "phaseId": "phase-1"});
        let assignment = generated_assignment(
            root_map,
            scheduled.as_object().expect("scheduled object"),
            round.as_object().expect("round object"),
            "room-101",
        )
        .expect("assignment builds");
        let objects = assignment
            .get("objects")
            .and_then(Value::as_array)
            .expect("objects array");
        let scoring = objects
            .iter()
            .find(|object| object.get("type").and_then(Value::as_str) == Some("ScoringRules"))
            .expect("scoring rules object");
        // The pinned revision 1 (24 tossups) wins over live tournament defaults (20) and over
        // the superseded revision 2, which the explicit snapshot id does not name.
        assert_eq!(
            scoring
                .get("regulation_tossup_count")
                .and_then(Value::as_u64),
            Some(24)
        );
        let generated_match = objects
            .iter()
            .find(|object| object.get("type").and_then(Value::as_str) == Some("Match"))
            .expect("match object");
        let extension = generated_match.get("_qbtcp").expect("qbtcp extension");
        assert_eq!(
            extension.get("definition_revision").and_then(Value::as_u64),
            Some(1)
        );
        assert_eq!(
            extension.get("definition_digest").and_then(Value::as_str),
            Some("digest-one")
        );
    }

    /// Transport parity (#783): the native builder must emit semantically
    /// identical `ScoringRules` to the canonical TypeScript builder for every
    /// golden vector. The corpus is generated from `scoringRulesObject`, so
    /// any divergence here is a split-brain assignment bug by definition.
    #[test]
    fn native_scoring_rules_match_the_canonical_golden_corpus() {
        let corpus = include_str!("../tests/parity/scoring-rules.json");
        let parsed: Value = serde_json::from_str(corpus).expect("corpus parses");
        let vectors = parsed
            .get("vectors")
            .and_then(Value::as_array)
            .expect("corpus vectors");
        assert!(
            vectors.len() >= 15,
            "corpus must cover the required competitive vectors"
        );
        for vector in vectors {
            let name = vector
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("<unnamed>");
            let rules = vector.get("rules").expect("vector rules");
            let expected = vector.get("expected").expect("vector expected");
            let actual = generated_scoring_rules(Some(rules), "scoring-rules-parity");
            assert_eq!(
                &actual, expected,
                "native builder diverges from canonical for vector {name}"
            );
        }
    }

    /// Digest integrity (#783): a pinned assignment attaches the snapshot
    /// digest only alongside rules translated from that same snapshot, with
    /// null tiers staying absent and the timed handoff carried.
    #[test]
    fn pinned_assignment_carries_matching_digest_rules_and_handoff() {
        let rules = json!({
            "tossupValue": 10,
            "superpowerValue": null,
            "powerValue": null,
            "negValue": null,
            "useBonuses": false,
            "bonusValue": 10,
            "tossupCount": 20,
            "bonusParts": 3,
            "minimumBonusParts": null,
            "maximumBonusScore": null,
            "bonusDivisor": null,
            "bouncebacks": false,
            "overtime": true,
            "overtimeTossupCount": 2,
            "overtimeBonuses": false,
            "timed": true,
            "lightning": false,
            "lightningCountPerTeam": 1,
            "lightningDivisor": 10,
            "maximumTossupCount": null,
            "maximumActivePlayers": 4
        });
        let root = json!({
            "tournament": {"id": "t-1", "name": "Local Invitational"},
            "teams": [
                {"id": "team-a", "name": "A"},
                {"id": "team-b", "name": "B"}
            ],
            "rooms": [{"id": "room-101", "name": "Room 101"}],
            "gameDefinitions": [
                {
                    "id": "def-1",
                    "scheduledGameId": "scheduled-1",
                    "revision": 3,
                    "digest": "digest-pinned",
                    "rules": rules
                }
            ]
        });
        let root_map = root.as_object().expect("root object");
        let scheduled = json!({
            "id": "scheduled-1",
            "leftTeamId": "team-a",
            "rightTeamId": "team-b",
            "definitionSnapshotId": "def-1"
        });
        let round = json!({"id": "round-1", "name": "Round 1", "number": 1, "phaseId": "phase-1"});
        let assignment = generated_assignment(
            root_map,
            scheduled.as_object().expect("scheduled object"),
            round.as_object().expect("round object"),
            "room-101",
        )
        .expect("assignment builds");
        let objects = assignment
            .get("objects")
            .and_then(Value::as_array)
            .expect("objects array");
        let scoring = objects
            .iter()
            .find(|object| object.get("type").and_then(Value::as_str) == Some("ScoringRules"))
            .expect("scoring rules object");
        // Null tiers stay absent: tossups-only Correct with no Power, Neg, or
        // bonus structure.
        let type_ids: Vec<&str> = scoring
            .get("answer_types")
            .and_then(Value::as_array)
            .expect("answer types")
            .iter()
            .filter_map(|entry| entry.get("id").and_then(Value::as_str))
            .collect();
        assert_eq!(type_ids, vec!["answer-correct"]);
        assert!(scoring.get("maximum_bonus_score").is_none());
        assert!(scoring.get("points_per_bonus_part").is_none());
        assert_eq!(
            scoring
                .get("minimum_overtime_question_count")
                .and_then(Value::as_u64),
            Some(2)
        );
        assert_eq!(
            scoring
                .get("overtime_includes_bonuses")
                .and_then(Value::as_bool),
            Some(false)
        );
        let generated_match = objects
            .iter()
            .find(|object| object.get("type").and_then(Value::as_str) == Some("Match"))
            .expect("match object");
        let extension = generated_match.get("_qbtcp").expect("qbtcp extension");
        assert_eq!(
            extension.get("definition_revision").and_then(Value::as_u64),
            Some(3)
        );
        assert_eq!(
            extension.get("definition_digest").and_then(Value::as_str),
            Some("digest-pinned")
        );
        assert_eq!(
            extension
                .get("scorekeeper")
                .and_then(|scorekeeper| scorekeeper.get("timed"))
                .and_then(Value::as_bool),
            Some(true)
        );
    }

    #[test]
    fn generated_assignment_uses_newest_live_snapshot_without_explicit_reference() {
        let root = json!({
            "tournament": {
                "id": "t-1",
                "name": "Local Invitational",
                "rules": {"tossupValue": 10, "tossupCount": 20, "bonusParts": 3}
            },
            "teams": [
                {"id": "team-a", "name": "A"},
                {"id": "team-b", "name": "B"}
            ],
            "gameDefinitions": [
                {
                    "id": "def-1",
                    "scheduledGameId": "scheduled-1",
                    "revision": 1,
                    "supersededById": "def-2",
                    "rules": {"tossupValue": 10, "tossupCount": 24, "bonusParts": 3}
                },
                {
                    "id": "def-2",
                    "scheduledGameId": "scheduled-1",
                    "revision": 2,
                    "rules": {"tossupValue": 10, "tossupCount": 26, "bonusParts": 3}
                }
            ]
        });
        let root_map = root.as_object().expect("root object");
        let scheduled =
            json!({"id": "scheduled-1", "leftTeamId": "team-a", "rightTeamId": "team-b"});
        let round = json!({"id": "round-1", "name": "Round 1", "number": 1, "phaseId": "phase-1"});
        let assignment = generated_assignment(
            root_map,
            scheduled.as_object().expect("scheduled object"),
            round.as_object().expect("round object"),
            "room-101",
        )
        .expect("assignment builds");
        let objects = assignment
            .get("objects")
            .and_then(Value::as_array)
            .expect("objects array");
        let scoring = objects
            .iter()
            .find(|object| object.get("type").and_then(Value::as_str) == Some("ScoringRules"))
            .expect("scoring rules object");
        // No explicit reference: the newest non-superseded revision (26) wins over revision 1
        // and over live defaults (20).
        assert_eq!(
            scoring
                .get("regulation_tossup_count")
                .and_then(Value::as_u64),
            Some(26)
        );
    }

    #[test]
    fn generated_assignment_refuses_dangling_definition_reference() {
        // The game names an issued definition that is no longer present (#718):
        // fail closed like the file/USB builder instead of adopting live defaults.
        let root = json!({
            "tournament": {
                "id": "t-1",
                "name": "Local Invitational",
                "rules": {"tossupValue": 10, "tossupCount": 20, "bonusParts": 3}
            },
            "teams": [
                {"id": "team-a", "name": "A"},
                {"id": "team-b", "name": "B"}
            ],
            "gameDefinitions": []
        });
        let root_map = root.as_object().expect("root object");
        let scheduled = json!({
            "id": "scheduled-1",
            "leftTeamId": "team-a",
            "rightTeamId": "team-b",
            "definitionSnapshotId": "def-issued-a"
        });
        let round = json!({"id": "round-1", "name": "Round 1", "number": 1, "phaseId": "phase-1"});
        assert!(
            generated_assignment(
                root_map,
                scheduled.as_object().expect("scheduled object"),
                round.as_object().expect("round object"),
                "room-101",
            )
            .is_none(),
            "a dangling pinned reference must not fall back to tournament defaults"
        );
    }

    #[test]
    fn generated_assignment_refuses_pinned_snapshot_without_rules() {
        // The referenced snapshot exists but carries no rules: still dangling (#718).
        let root = json!({
            "tournament": {
                "id": "t-1",
                "name": "Local Invitational",
                "rules": {"tossupValue": 10, "tossupCount": 20, "bonusParts": 3}
            },
            "teams": [
                {"id": "team-a", "name": "A"},
                {"id": "team-b", "name": "B"}
            ],
            "gameDefinitions": [
                {
                    "id": "def-issued-a",
                    "scheduledGameId": "scheduled-1",
                    "revision": 1,
                    "digest": "digest-a"
                }
            ]
        });
        let root_map = root.as_object().expect("root object");
        let scheduled = json!({
            "id": "scheduled-1",
            "leftTeamId": "team-a",
            "rightTeamId": "team-b",
            "definitionSnapshotId": "def-issued-a"
        });
        let round = json!({"id": "round-1", "name": "Round 1", "number": 1, "phaseId": "phase-1"});
        assert!(
            generated_assignment(
                root_map,
                scheduled.as_object().expect("scheduled object"),
                round.as_object().expect("round object"),
                "room-101",
            )
            .is_none(),
            "a pinned snapshot without rules must not fall back to tournament defaults"
        );
    }
}
