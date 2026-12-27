//! Where Director can be reached right now.

use std::net::Ipv4Addr;

/// This computer's addresses on local networks, most likely first. Skips VPNs and virtual machines, which
/// a scoring device cannot reach.
pub fn local() -> Vec<Ipv4Addr> {
    let mut found: Vec<(u8, Ipv4Addr)> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| {
            let std::net::IpAddr::V4(ip) = i.ip() else { return None };
            let odd = ["utun", "tun", "tap", "vmnet", "vEthernet", "docker", "br-", "veth", "bridge", "awdl", "llw"];
            if ip.is_loopback() || ip.is_link_local() || odd.iter().any(|p| i.name.starts_with(p)) {
                return None;
            }
            Some((if ip.is_private() { 0 } else { 1 }, ip))
        })
        .collect();
    found.sort();
    found.dedup();
    found.into_iter().map(|(_, ip)| ip).take(4).collect()
}

/// Answers for Director's own `.local` name, so a card still works after its address changes.
pub struct Named {
    daemon: mdns_sd::ServiceDaemon,
}

impl Named {
    /// `name` is a bare host label. Some networks block this; that is fine, addresses are tried too.
    pub fn announce(name: &str, port: u16) -> Option<Named> {
        let daemon = mdns_sd::ServiceDaemon::new().ok()?;
        let host = format!("{name}.local.");
        let service = mdns_sd::ServiceInfo::new("_qbsheet._udp.local.", name, &host, (), port, None).ok()?.enable_addr_auto();
        daemon.register(service).ok()?;
        Some(Named { daemon })
    }
}

impl Drop for Named {
    fn drop(&mut self) {
        let _ = self.daemon.shutdown();
    }
}
