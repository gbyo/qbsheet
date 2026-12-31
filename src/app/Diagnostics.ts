/**
 * Everything one device knows about itself, in a file somebody can send.
 *
 * # The problem this solves
 *
 * "Room 12 is acting up." That sentence arrives at a tournament desk with no other information, and
 * every fact that would resolve it is inside a Chromebook two floors up: which build it is running,
 * whether storage is durable, how many games it is holding, and what broke. Walking a director through
 * eleven screens over a radio does not work. One button that produces one file does.
 *
 * # What is deliberately not in it
 *
 * Credentials. Any URL query string. Anything a scorekeeper typed into a free-text box.
 *
 * This is the reason the export can be offered at all. A diagnostics file is going to be emailed to
 * whoever is helping, forwarded twice, and left in a downloads folder on a shared laptop. So the bundle
 * is built by *naming every field that goes in* rather than by serializing objects that happen to be
 * nearby — the opposite of how a debug dump is usually written, and the only shape where a secret
 * cannot arrive by accident.
 */
import { IBuildVersion, buildVersion } from '../pwa/BuildVersion';
import { IWorkerBuild } from '../pwa/AppUpdate';
import { IErrorEntry, errorLog } from './ErrorLog';
import { IUnreadableRecord } from '../game/GameRecordUpgrade';
import { downloadFile } from '../integrations/file/QbjDownload';

/** The format of the file itself, so a future reader knows what it is looking at. */
export const diagnosticsVersion = 2;

/** One readiness check, flattened out of whatever the screen was rendering. */
export interface IDiagnosticCheck {
  id: string;
  title: string;
  state: string;
  kind: string;
  detail: string;
}

export interface IDiagnosticsInput {
  build?: IBuildVersion;
  /** What the worker serving this page says it is. A mismatch with `build` is itself a finding. */
  worker?: IWorkerBuild | null;
  /** True when a newer build is installed and waiting. */
  updateWaiting?: boolean;
  checks?: IDiagnosticCheck[];
  /** Storage facts, as the readiness screen measured them. */
  persistence?: {
    recordStoreDurable?: boolean;
    localStorageWorks?: boolean;
    persistentStorage?: boolean | null;
    storageUsage?: number;
    storageQuota?: number;
  };
  /** How many games are saved, and how many this build could not read. */
  games?: { saved: number; unfinished: number; unreadable: IUnreadableRecord[] };
  errors?: IErrorEntry[];
  /** Injected so a test gets a stable file. */
  now?: Date;
}

export interface IDiagnosticsBundle {
  diagnosticsVersion: number;
  /** ISO 8601, and the device's own idea of the time — which is occasionally the bug. */
  generatedAt: string;
  /** Minutes offset from UTC, because a device with the wrong timezone reads as the wrong hour. */
  timezoneOffsetMinutes: number;
  build: IBuildVersion;
  worker: IWorkerBuild | null;
  updateWaiting: boolean;
  browser: { userAgent: string; language: string; platform?: string; screen?: string; online: boolean };
  persistence: NonNullable<IDiagnosticsInput['persistence']>;
  games: { saved: number; unfinished: number; unreadable: IUnreadableRecord[] };
  checks: IDiagnosticCheck[];
  errors: IErrorEntry[];
}

function browserFacts(): IDiagnosticsBundle['browser'] {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  const legacyPlatform = (nav as (Navigator & { platform?: string }) | undefined)?.platform;
  return {
    // The user agent is the browser and OS in one string, which is exactly the question being asked
    // ("is this the Chromebook fleet or somebody's iPad?").
    userAgent: nav?.userAgent ?? 'unknown',
    language: nav?.language ?? 'unknown',
    ...(legacyPlatform ? { platform: legacyPlatform } : {}),
    ...(typeof window !== 'undefined' && window.screen
      ? { screen: `${window.screen.width}×${window.screen.height} @${window.devicePixelRatio ?? 1}x` }
      : {}),
    online: nav?.onLine ?? false,
  };
}

export function buildDiagnostics(input: IDiagnosticsInput = {}): IDiagnosticsBundle {
  const now = input.now ?? new Date();
  return {
    diagnosticsVersion,
    generatedAt: now.toISOString(),
    timezoneOffsetMinutes: -now.getTimezoneOffset(),
    build: input.build ?? buildVersion,
    worker: input.worker ?? null,
    updateWaiting: input.updateWaiting ?? false,
    browser: browserFacts(),
    persistence: input.persistence ?? {},
    games: input.games ?? { saved: 0, unfinished: 0, unreadable: [] },
    checks: input.checks ?? [],
    errors: input.errors ?? errorLog.entries(),
  };
}

/**
 * The filename.
 *
 * Carries the build and the minute, because the first thing that happens to one of these is that three
 * of them from three devices end up in the same folder. No room name: a filename is the one part of a
 * download that shows up in screenshots and shoulder-surfing range.
 */
export function diagnosticsFilename(bundle: IDiagnosticsBundle): string {
  const stamp = bundle.generatedAt.replace(/[:.]/g, '-').replace(/Z$/, '');
  return `qbsheet-diagnostics-${bundle.build.commit}-${stamp}.json`;
}

/**
 * Field names that must never appear in an exported bundle, whatever they contain.
 *
 * The reliable half of the check below. A field called `roomToken` is wrong even if it is empty, because
 * its existence means somebody spread a whole object into the bundle and the next person to add a
 * credential to that object will not think about this file at all.
 */
const forbiddenFields =
  /(token|secret|password|pairing[_-]?code|authorization|credential|deviceid|roomid|sessionid)/i;

/**
 * What a credential looks like when nobody labelled it.
 *
 * Deliberately narrow: at least 24 characters of unbroken letters-and-digits with both present. That is
 * the shape of a JWT segment, a hex session id, a base64url token. It is emphatically *not* the shape of
 * the things that legitimately appear here — `tournament-laptop-1.local` and
 * `qbsheet-shell-ba0f64fe8df2f006` both break at their hyphens, and a version or a timestamp breaks at
 * its dots and colons.
 *
 * An earlier version of this allowed hyphens and underscores in the run, which flagged every hyphenated
 * hostname and the worker's own cache name — a check that cries wolf gets an allow-list bolted onto it
 * and then stops being a check at all.
 */
const unlabelledCredential = /(?=[A-Za-z0-9]{24,})(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{24,}/;

/**
 * The last line of defence, run before any file is written.
 *
 * Refuses a field whose name says it holds a credential, and a value shaped like one. A diagnostics
 * download that fails loudly is a bug report. One that quietly contains a secret is not.
 */
export function findLeaks(bundle: IDiagnosticsBundle): string[] {
  const leaks: string[] = [];

  const visit = (value: unknown, path: string) => {
    if (typeof value === 'string') {
      // The user agent is a long string chosen by the browser vendor and is the point of the field.
      if (path !== 'diagnostics.browser.userAgent' && unlabelledCredential.test(value)) {
        leaks.push(`${path} contains something shaped like a credential`);
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((entry, index) => visit(entry, `${path}[${index}]`));
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, nested] of Object.entries(value)) {
        if (forbiddenFields.test(key)) {
          leaks.push(`${path}.${key} is a field name that must never be exported`);
          continue;
        }
        visit(nested, `${path}.${key}`);
      }
    }
  };
  visit(bundle, 'diagnostics');

  return leaks;
}

export function serializeDiagnostics(bundle: IDiagnosticsBundle): string {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

export type DiagnosticsOutcome =
  | { ok: true; fileName: string }
  /** The browser gave us no way to write a file. Same failure the QBJ backup can have. */
  | { ok: false; reason: 'no-download' }
  /** The safety scan found something. Deliberately loud; see `findLeaks`. */
  | { ok: false; reason: 'unsafe'; leaks: string[] };

/**
 * Build the bundle, check it, and write it.
 *
 * The order is the point: nothing is written until `findLeaks` has passed. A caller cannot get the file
 * without the check, because there is no exported path that produces one.
 */
export function downloadDiagnostics(
  input: IDiagnosticsInput = {},
  write: (contents: string, fileName: string) => boolean = downloadFile,
): DiagnosticsOutcome {
  const bundle = buildDiagnostics(input);
  const leaks = findLeaks(bundle);
  if (leaks.length > 0) return { ok: false, reason: 'unsafe', leaks };
  const fileName = diagnosticsFilename(bundle);
  return write(serializeDiagnostics(bundle), fileName)
    ? { ok: true, fileName }
    : { ok: false, reason: 'no-download' };
}
