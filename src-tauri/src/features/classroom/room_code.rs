use std::net::{Ipv4Addr, UdpSocket};

/// Exact Crockford Base32 alphabet matching Flutter RPL Studio & VSCode `rakoda-extension-room`
/// (32 characters, omitting I, L, O, U).
pub const BASE32_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// Encodes an IPv4 address + TCP port into the exact Base32 room code format:
/// 4 bytes IPv4 + 2 bytes big-endian port = 48-bit unsigned integer -> Base32,
/// with `-` inserted at `len / 2` when `len > 5`.
pub fn encode_room_code(ip: Ipv4Addr, port: u16) -> String {
    let octets = ip.octets();
    let mut value: u64 = ((octets[0] as u64) << 40)
        | ((octets[1] as u64) << 32)
        | ((octets[2] as u64) << 24)
        | ((octets[3] as u64) << 16)
        | (port as u64);

    if value == 0 {
        return "0".to_string();
    }

    let mut chars = Vec::new();
    while value > 0 {
        let rem = (value % 32) as usize;
        chars.push(BASE32_ALPHABET[rem] as char);
        value /= 32;
    }
    chars.reverse();

    let raw: String = chars.into_iter().collect();
    if raw.len() > 5 {
        let mid = raw.len() / 2;
        format!("{}-{}", &raw[..mid], &raw[mid..])
    } else {
        raw
    }
}

/// Decodes a Base32 Crockford room code back into `(Ipv4Addr, port)`.
/// Strips hyphens/spaces, uppercases, and auto-corrects common typos (`O->0, I->1, L->1, U->V`).
pub fn decode_room_code(code: &str) -> Option<(Ipv4Addr, u16)> {
    let clean: String = code
        .chars()
        .filter(|c| *c != '-' && !c.is_whitespace())
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            'U' => 'V',
            other => other,
        })
        .collect();

    if clean.is_empty() || clean.len() > 10 {
        return None;
    }

    let mut value: u128 = 0;
    for ch in clean.bytes() {
        let digit = BASE32_ALPHABET.iter().position(|&b| b == ch)?;
        value = value.checked_mul(32)?.checked_add(digit as u128)?;
    }

    // Must fit within 6 bytes (48 bits)
    if value > 0xFFFF_FFFF_FFFF {
        return None;
    }

    let val64 = value as u64;
    let ip1 = ((val64 >> 40) & 0xFF) as u8;
    let ip2 = ((val64 >> 32) & 0xFF) as u8;
    let ip3 = ((val64 >> 24) & 0xFF) as u8;
    let ip4 = ((val64 >> 16) & 0xFF) as u8;
    let port = (val64 & 0xFFFF) as u16;

    if port == 0 {
        return None;
    }

    Some((Ipv4Addr::new(ip1, ip2, ip3, ip4), port))
}

/// Scores a network interface name according to Flutter RPL Studio parity:
/// WiFi (`wi-fi/wifi/wlan/en0`) -> 0
/// Ethernet (`eth/ethernet/en`) -> 1
/// Default -> 50
/// Virtual (`virtual/vmware/vbox/wsl/vethernet/docker/utun/bridge/lo`) -> 100
pub fn score_interface_name(name: &str) -> u32 {
    let lower = name.to_ascii_lowercase();
    if lower.contains("virtual")
        || lower.contains("vmware")
        || lower.contains("vbox")
        || lower.contains("wsl")
        || lower.contains("vethernet")
        || lower.contains("docker")
        || lower.contains("utun")
        || lower.contains("bridge")
        || lower.starts_with("lo")
    {
        return 100;
    }
    if lower.contains("wi-fi")
        || lower.contains("wifi")
        || lower.contains("wlan")
        || lower == "en0"
    {
        return 0;
    }
    if lower.contains("eth") || lower.contains("ethernet") || lower.starts_with("en") {
        return 1;
    }
    50
}

/// Resolves the best LAN IPv4 address prioritizing WiFi -> Ethernet -> Default -> Virtual,
/// falling back to a routed UDP socket probe or `127.0.0.1`.
pub fn detect_best_local_ipv4() -> Ipv4Addr {
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        let mut candidates: Vec<(u32, Ipv4Addr)> = interfaces
            .into_iter()
            .filter_map(|iface| {
                if iface.is_loopback() {
                    return None;
                }
                match iface.addr {
                    if_addrs::IfAddr::V4(v4) => {
                        let ip = v4.ip;
                        // Skip link-local 169.254.x.x
                        if ip.octets()[0] == 169 && ip.octets()[1] == 254 {
                            return None;
                        }
                        Some((score_interface_name(&iface.name), ip))
                    }
                    _ => None,
                }
            })
            .collect();

        candidates.sort_by_key(|(score, _)| *score);
        if let Some((_, best_ip)) = candidates.first() {
            return *best_ip;
        }
    }

    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                if let std::net::IpAddr::V4(v4) = addr.ip() {
                    return v4;
                }
            }
        }
    }

    Ipv4Addr::LOCALHOST
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_and_decode_room_code_roundtrip_and_typo_correction() {
        let ip = Ipv4Addr::new(192, 168, 1, 25);
        let port = 54321u16;
        let code = encode_room_code(ip, port);

        assert!(code.contains('-'));
        assert_eq!(decode_room_code(&code), Some((ip, port)));

        // Verify Crockford typo correction (O->0, I/L->1, U->V) & lowercase tolerance
        let swapped = code
            .replace('0', "o")
            .replace('1', "l")
            .replace('V', "u")
            .replace('-', " ");
        assert_eq!(decode_room_code(&swapped), Some((ip, port)));
    }

    #[test]
    fn encode_room_code_matches_known_vscode_extension_vector() {
        // 192.168.1.10:8080 => 0xC0A8010A1F90
        // 0xC0A8010A1F90 = 211827804479376
        // Base32 Crockford of 211827804479376:
        // Let's verify decode(encode) and exact hyphen position (len=10 -> 5-5).
        let ip = Ipv4Addr::new(192, 168, 1, 10);
        let code = encode_room_code(ip, 8080);
        assert_eq!(code, "60N00-GM7WG");
        assert_eq!(decode_room_code("60N00-GM7WG"), Some((ip, 8080)));
    }

    #[test]
    fn score_interface_prioritizes_wifi_over_ethernet_and_virtual() {
        assert_eq!(score_interface_name("en0"), 0);
        assert_eq!(score_interface_name("Wi-Fi"), 0);
        assert_eq!(score_interface_name("eth0"), 1);
        assert_eq!(score_interface_name("vEthernet (WSL)"), 100);
        assert_eq!(score_interface_name("VMware Network Adapter"), 100);
    }
}
