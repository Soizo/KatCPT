//! SSRF-guarded HTTP fetch for model-supplied URLs (webfetch and media fetch).
//! User-configured provider, SearXNG and TTS endpoints keep their own paths;
//! only URLs chosen by the model come through here. Every hop re-validates
//! scheme, credentials and hostname, pins DNS to an address set that contains
//! no blocked IP, disables ambient proxies and automatic redirects, and streams
//! the body under a hard byte cap and one overall deadline.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use reqwest::{Client, Url};
use serde::Serialize;

const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const MAX_TIMEOUT_MS: u64 = 60_000;
const MAX_REDIRECTS: usize = 5;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelFetchResponse {
  status: u16,
  url: String,
  content_type: Option<String>,
  cf_mitigated: Option<String>,
  data_base64: String,
}

enum TargetPin {
  IpLiteral,
  Domain { domain: String, addr: SocketAddr },
}

fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
  let octets = ip.octets();
  ip.is_loopback()
    || ip.is_private()
    || ip.is_link_local()
    || ip.is_unspecified()
    || ip.is_multicast()
    || ip.is_broadcast()
    || ip.is_documentation()
    // 0.0.0.0/8 ("this network"), not just the exact 0.0.0.0 address.
    || octets[0] == 0
    // CGNAT 100.64.0.0/10.
    || (octets[0] == 100 && (64..=127).contains(&octets[1]))
    // Benchmarking 198.18.0.0/15.
    || (octets[0] == 198 && (18..=19).contains(&octets[1]))
}

fn is_blocked_ip(ip: IpAddr) -> bool {
  match ip {
    IpAddr::V4(v4) => is_blocked_ipv4(v4),
    IpAddr::V6(v6) => {
      if v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() {
        return true;
      }
      if let Some(mapped) = v6.to_ipv4_mapped() {
        return is_blocked_ipv4(mapped);
      }
      let segments = v6.segments();
      // IPv4-compatible ::a.b.c.d (also :: and ::1, which map into 0.0.0.0/8).
      if segments[..6].iter().all(|&segment| segment == 0) {
        let v4 = Ipv4Addr::from([
          (segments[6] >> 8) as u8,
          segments[6] as u8,
          (segments[7] >> 8) as u8,
          segments[7] as u8,
        ]);
        return is_blocked_ipv4(v4);
      }
      // ULA fc00::/7 and link-local fe80::/10.
      (segments[0] & 0xfe00) == 0xfc00 || (segments[0] & 0xffc0) == 0xfe80
    }
  }
}

fn unbracket_host(raw: &str) -> &str {
  raw.trim_start_matches('[').trim_end_matches(']')
}

/// Synchronous checks that do not need DNS: scheme, embedded credentials,
/// local hostnames and literal IP addresses (already normalized by `Url`).
fn validate_url(url: &Url) -> Result<(), String> {
  if url.scheme() != "http" && url.scheme() != "https" {
    return Err("only http and https URLs are allowed".to_string());
  }
  if !url.username().is_empty() || url.password().is_some() {
    return Err("URLs with embedded credentials are not allowed".to_string());
  }
  let raw_host = url
    .host_str()
    .ok_or_else(|| "URL must have a host".to_string())?;
  let host = unbracket_host(raw_host);
  let domain = host.to_ascii_lowercase();
  let domain = domain.trim_end_matches('.');
  if domain == "localhost" || domain.ends_with(".local") {
    return Err("local hostnames are not allowed".to_string());
  }
  if let Ok(ip) = host.parse::<IpAddr>() {
    if is_blocked_ip(ip) {
      return Err(format!("target IP {ip} is not allowed"));
    }
  }
  Ok(())
}

fn parse_checked_url(raw: &str) -> Result<Url, String> {
  let url = Url::parse(raw).map_err(|e| format!("invalid URL: {e}"))?;
  validate_url(&url)?;
  Ok(url)
}

fn next_redirect_url(current: &Url, location: &str) -> Result<Url, String> {
  let next = current
    .join(location)
    .map_err(|e| format!("invalid redirect Location: {e}"))?;
  validate_url(&next)?;
  Ok(next)
}

fn pin_from_addrs(domain: &str, addrs: &[SocketAddr]) -> Result<TargetPin, String> {
  if addrs.is_empty() {
    return Err(format!("DNS lookup returned no addresses for {domain}"));
  }
  // Conservative: one blocked answer among many is enough to refuse the host.
  if addrs.iter().any(|addr| is_blocked_ip(addr.ip())) {
    return Err(format!("{domain} resolves to a blocked IP address"));
  }
  Ok(TargetPin::Domain {
    domain: domain.to_string(),
    addr: addrs[0],
  })
}

async fn resolve_checked_target(url: &Url) -> Result<TargetPin, String> {
  validate_url(url)?;
  let raw_host = url
    .host_str()
    .ok_or_else(|| "URL must have a host".to_string())?;
  let host = unbracket_host(raw_host);
  if let Ok(ip) = host.parse::<IpAddr>() {
    if is_blocked_ip(ip) {
      return Err(format!("target IP {ip} is not allowed"));
    }
    return Ok(TargetPin::IpLiteral);
  }
  let port = url
    .port_or_known_default()
    .ok_or_else(|| "URL has no port".to_string())?;
  let resolved = tokio::net::lookup_host((host, port))
    .await
    .map_err(|e| format!("DNS lookup failed for {host}: {e}"))?;
  let addrs: Vec<SocketAddr> = resolved.collect();
  pin_from_addrs(host, &addrs)
}

fn client_for(target: &TargetPin, timeout: Duration) -> Result<Client, String> {
  let mut builder = Client::builder()
    .redirect(reqwest::redirect::Policy::none())
    // A proxy would resolve the hostname itself and bypass the pinned IP.
    .no_proxy()
    .timeout(timeout);
  if let TargetPin::Domain { domain, addr } = target {
    // Pins the connection IP while keeping the URL host and TLS SNI.
    builder = builder.resolve(domain, *addr);
  }
  builder
    .build()
    .map_err(|e| format!("could not build HTTP client: {e}"))
}

fn header_value(headers: &reqwest::header::HeaderMap, name: &str) -> Option<String> {
  headers
    .get(name)
    .and_then(|value| value.to_str().ok())
    .map(str::to_owned)
}

async fn fetch_checked(
  initial_url: Url,
  max_bytes: u32,
  timeout: Duration,
) -> Result<ModelFetchResponse, String> {
  let mut current = initial_url;
  let mut redirects = 0usize;
  loop {
    let target = resolve_checked_target(&current).await?;
    let client = client_for(&target, timeout)?;
    let mut response = client
      .get(current.clone())
      .send()
      .await
      .map_err(|e| format!("request failed: {e}"))?;
    let status = response.status().as_u16();

    if matches!(status, 301 | 302 | 303 | 307 | 308) {
      if redirects >= MAX_REDIRECTS {
        return Err(format!("too many redirects (limit {MAX_REDIRECTS})"));
      }
      let location = response
        .headers()
        .get("location")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| {
          "redirect response has no valid Location header".to_string()
        })?;
      let next = next_redirect_url(&current, location)?;
      drop(response);
      current = next;
      redirects += 1;
      continue;
    }

    let content_type = header_value(response.headers(), "content-type");
    let cf_mitigated = header_value(response.headers(), "cf-mitigated");
    let final_url = current.to_string();

    // Non-2xx bodies are never downloaded; the caller reports the HTTP status
    // or bot-check header from a bounded, body-free response.
    if !(200..300).contains(&status) {
      return Ok(ModelFetchResponse {
        status,
        url: final_url,
        content_type,
        cf_mitigated,
        data_base64: String::new(),
      });
    }

    if response
      .content_length()
      .is_some_and(|len| len > u64::from(max_bytes))
    {
      return Err(format!("response exceeds the {max_bytes} byte limit"));
    }

    let limit = usize::try_from(max_bytes).unwrap_or(usize::MAX);
    let mut bytes = Vec::new();
    while let Some(chunk) = response
      .chunk()
      .await
      .map_err(|e| format!("failed to read response body: {e}"))?
    {
      if chunk.len() > limit.saturating_sub(bytes.len()) {
        // Drop the response immediately instead of draining the stream.
        drop(response);
        return Err(format!("response exceeds the {max_bytes} byte limit"));
      }
      bytes.extend_from_slice(&chunk);
    }

    return Ok(ModelFetchResponse {
      status,
      url: final_url,
      content_type,
      cf_mitigated,
      data_base64: BASE64.encode(bytes),
    });
  }
}

#[tauri::command]
pub(crate) async fn model_fetch_url(
  url: String,
  max_bytes: u32,
  timeout_ms: Option<u64>,
) -> Result<ModelFetchResponse, String> {
  let timeout_ms = timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS).min(MAX_TIMEOUT_MS);
  let timeout = Duration::from_millis(timeout_ms);
  let initial = parse_checked_url(&url)?;
  // One overall deadline covers every redirect hop, DNS lookup and body read.
  tokio::time::timeout(timeout, fetch_checked(initial, max_bytes, timeout))
    .await
    .map_err(|_| format!("request timed out after {timeout_ms} ms"))?
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::io::ErrorKind;

  fn ip(value: &str) -> IpAddr {
    value.parse().unwrap()
  }

  #[test]
  fn blocked_ipv4_ranges_and_special_addresses() {
    for value in [
      "127.0.0.1",
      "127.255.255.254",
      "10.0.0.1",
      "10.255.255.255",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "192.168.255.255",
      "169.254.169.254",
      "100.64.0.0",
      "100.64.10.20",
      "100.127.255.255",
      "0.0.0.0",
      "0.1.2.3",
      "0.255.255.255",
      "255.255.255.255",
      "224.0.0.1",
      "239.1.2.3",
      "192.0.2.10",
      "198.51.100.10",
      "203.0.113.10",
      "198.18.0.1",
      "198.19.255.254",
    ] {
      assert!(is_blocked_ip(ip(value)), "expected {value} to be blocked");
    }
  }

  #[test]
  fn allowed_public_ipv4_and_edge_boundaries() {
    for value in [
      "1.1.1.1",
      "8.8.8.8",
      "93.184.216.34",
      "100.63.255.255",
      "100.128.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "198.17.255.255",
      "198.20.0.1",
    ] {
      assert!(!is_blocked_ip(ip(value)), "expected {value} to be allowed");
    }
  }

  #[test]
  fn blocked_ipv6_ula_link_local_and_mapped_ipv4() {
    for value in [
      "::1",
      "::",
      "ff02::1",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "febf::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "::ffff:192.168.1.1",
      "::ffff:169.254.169.254",
      "::ffff:100.64.0.1",
      "::ffff:0.0.0.0",
      "::ffff:7f00:1",
      "::127.0.0.1",
      "::7f00:1",
    ] {
      assert!(is_blocked_ip(ip(value)), "expected {value} to be blocked");
    }
    for value in [
      "2001:4860:4860::8888",
      "2606:4700:4700::1111",
      "fec0::1",
      "::ffff:8.8.8.8",
      "::8.8.8.8",
    ] {
      assert!(!is_blocked_ip(ip(value)), "expected {value} to be allowed");
    }
  }

  #[test]
  fn rejects_non_http_schemes_and_embedded_credentials() {
    for value in [
      "file:///etc/passwd",
      "ftp://example.com/file",
      "data:text/plain,hello",
      "javascript:alert(1)",
      "ws://example.com/socket",
      "gopher://example.com/",
      "http://user:pass@example.com/",
      "https://user@example.com/",
      "http://:secret@example.com/",
      "http://localhost:8080/",
      "https://LOCALHOST/",
      "http://localhost./",
      "http://printer.local/",
      "https://Printer.LOCAL./page",
      "http://127.0.0.1/",
      "http://127.1/",
      "http://0x7f000001/",
      "http://2130706433/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:7f00:1]/",
      "http://169.254.169.254/latest/meta-data/",
      "http://0.0.0.0/",
    ] {
      assert!(parse_checked_url(value).is_err(), "expected {value} to fail");
    }
  }

  #[test]
  fn accepts_public_urls_and_public_ip_literals() {
    for value in [
      "https://example.com/path?q=1",
      "http://example.com:8080/",
      "https://93.184.216.34/",
      "https://[2001:4860:4860::8888]/",
    ] {
      assert!(parse_checked_url(value).is_ok(), "expected {value} to pass");
    }
  }

  #[test]
  fn redirect_locations_resolve_relative_and_recheck_policy() {
    let base = Url::parse("https://example.com/a/b/page?old=1").unwrap();
    assert_eq!(
      next_redirect_url(&base, "../next?y=2").unwrap().as_str(),
      "https://example.com/a/next?y=2"
    );
    assert_eq!(
      next_redirect_url(&base, "../../next?y=2").unwrap().as_str(),
      "https://example.com/next?y=2"
    );
    assert_eq!(
      next_redirect_url(&base, "/root").unwrap().as_str(),
      "https://example.com/root"
    );
    assert_eq!(
      next_redirect_url(&base, "//cdn.example.com/x")
        .unwrap()
        .as_str(),
      "https://cdn.example.com/x"
    );
    let http_base = Url::parse("http://example.com/a").unwrap();
    assert_eq!(
      next_redirect_url(&http_base, "//cdn.example.com/x")
        .unwrap()
        .as_str(),
      "http://cdn.example.com/x"
    );

    for location in [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "ftp://example.com/",
      "//localhost/admin",
      "//printer.local/",
      "https://user:pw@other.example.com/",
      "http://127.0.0.1/",
      "http://[::1]/",
      "http://[broken",
    ] {
      assert!(
        next_redirect_url(&base, location).is_err(),
        "expected redirect {location} to fail"
      );
    }
  }

  #[test]
  fn dns_pin_requires_nonempty_all_safe_addresses() {
    assert!(pin_from_addrs("example.com", &[]).is_err());

    let mixed = vec![
      "93.184.216.34:443".parse().unwrap(),
      "127.0.0.1:443".parse().unwrap(),
    ];
    assert!(pin_from_addrs("example.com", &mixed).is_err());

    let safe = vec![
      "93.184.216.34:443".parse().unwrap(),
      "8.8.8.8:443".parse().unwrap(),
    ];
    let Ok(TargetPin::Domain { domain, addr }) = pin_from_addrs("example.com", &safe)
    else {
      panic!("expected safe address set to produce a pinned domain target");
    };
    assert_eq!(domain, "example.com");
    assert_eq!(addr, safe[0]);
  }

  #[tokio::test]
  async fn loopback_targets_are_refused_before_connecting() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let port = listener.local_addr().unwrap().port();

    for url in [
      format!("http://127.0.0.1:{port}/"),
      format!("http://localhost:{port}/"),
      format!("http://[::1]:{port}/"),
    ] {
      let result = model_fetch_url(url, 1024, Some(2_000)).await;
      assert!(result.is_err());
    }

    // Refusal happened before any TCP connect reached the listening socket.
    assert_eq!(
      listener.accept().unwrap_err().kind(),
      ErrorKind::WouldBlock
    );
  }
}
