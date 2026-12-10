//! Secrets in the OS keychain: the macOS Security-framework backend and the
//! keyring backend elsewhere, behind a process-wide read cache so one grant
//! per run covers every request.

use crate::safe_name;

/// macOS secrets: items live in the login keychain with an access list that
/// trusts this app, so another application cannot read them silently. An
/// ad-hoc dev build gets a new signature every time it is compiled, which the
/// system treats as a new application, so a rebuild may prompt once; the
/// session cache in the command layer bounds that to one read per run.
#[cfg(target_os = "macos")]
mod macos_keys {
  use core_foundation::base::{CFRelease, CFTypeRef, TCFType};
  use core_foundation::boolean::kCFBooleanTrue;
  use core_foundation::data::CFData;
  use core_foundation::dictionary::CFMutableDictionary;
  use core_foundation::string::{CFString, CFStringRef};
  use core_foundation_sys::array::{
    CFArrayCreate, CFArrayRef, kCFTypeArrayCallBacks,
  };
  use core_foundation_sys::base::kCFAllocatorDefault;
  use core_foundation_sys::dictionary::CFDictionaryRef;
  use security_framework_sys::item::{
    kSecAttrAccount, kSecAttrService, kSecClass, kSecClassGenericPassword,
    kSecMatchLimit, kSecReturnData, kSecValueData,
  };
  use std::os::raw::{c_char, c_void};
  use std::ptr;

  const SERVICE: &str = "katcpt";
  const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;

  type SecAccessRef = *const c_void;
  type SecTrustedApplicationRef = *const c_void;

  // Plain Security framework C API; the sys crate wraps neither the access
  // list nor kSecAttrAccess, so declare them here.
  unsafe extern "C" {
    static kSecAttrAccess: CFStringRef;
    static kSecMatchLimitOne: CFStringRef;
    fn SecTrustedApplicationCreateFromPath(
      path: *const c_char,
      app: *mut SecTrustedApplicationRef,
    ) -> i32;
    fn SecAccessCreate(
      descriptor: CFStringRef,
      trustedlist: CFArrayRef,
      access: *mut SecAccessRef,
    ) -> i32;
    fn SecItemAdd(attributes: CFDictionaryRef, result: *mut CFTypeRef) -> i32;
    fn SecItemCopyMatching(
      query: CFDictionaryRef,
      result: *mut CFTypeRef,
    ) -> i32;
    fn SecItemUpdate(query: CFDictionaryRef, changes: CFDictionaryRef) -> i32;
    fn SecItemDelete(query: CFDictionaryRef) -> i32;
  }

  fn base_query(service: &CFString, account: &CFString) -> CFMutableDictionary {
    unsafe {
      let mut dict = CFMutableDictionary::new();
      dict.set(
        kSecClass as *const c_void,
        kSecClassGenericPassword as *const c_void,
      );
      dict.set(
        kSecAttrService as *const c_void,
        service.as_concrete_TypeRef() as *const c_void,
      );
      dict.set(
        kSecAttrAccount as *const c_void,
        account.as_concrete_TypeRef() as *const c_void,
      );
      dict
    }
  }

  pub fn set(reference: &str, secret: &str) -> Result<(), String> {
    let service = CFString::from(SERVICE);
    let account = CFString::from(reference);
    let value = CFData::from_buffer(secret.as_bytes());
    unsafe {
      // Update in place so the item keeps its access list: a grant the user
      // already gave must survive a key edit, and only a missing item is new.
      let query = base_query(&service, &account);
      let mut changes = CFMutableDictionary::new();
      changes.set(
        kSecValueData as *const c_void,
        value.as_concrete_TypeRef() as *const c_void,
      );
      let status = SecItemUpdate(query.as_concrete_TypeRef(), changes.as_concrete_TypeRef());
      if status == 0 {
        return Ok(());
      }
      if status != ERR_SEC_ITEM_NOT_FOUND {
        return Err(format!("keychain update: {status}"));
      }

      // A NULL path means "this process", not "any application": the access
      // list trusts KatCPT alone. A rebuild changes the ad-hoc signature, so
      // the system may ask once for the new binary; the session cache keeps
      // that to one prompt per run.
      let mut trusted_self: SecTrustedApplicationRef = ptr::null();
      let status = SecTrustedApplicationCreateFromPath(ptr::null(), &mut trusted_self);
      if status != 0 {
        return Err(format!("keychain trust: {status}"));
      }
      let values = [trusted_self];
      let apps =
        CFArrayCreate(kCFAllocatorDefault, values.as_ptr(), 1, &kCFTypeArrayCallBacks);
      let label = CFString::from("KatCPT");
      let mut access: SecAccessRef = ptr::null();
      let status = SecAccessCreate(label.as_concrete_TypeRef(), apps, &mut access);
      CFRelease(apps as CFTypeRef);
      if status != 0 {
        return Err(format!("keychain access: {status}"));
      }
      let mut dict = base_query(&service, &account);
      dict.set(
        kSecValueData as *const c_void,
        value.as_concrete_TypeRef() as *const c_void,
      );
      dict.set(kSecAttrAccess as *const c_void, access);
      let status = SecItemAdd(dict.as_concrete_TypeRef(), ptr::null_mut());
      CFRelease(access as CFTypeRef);
      if status != 0 {
        return Err(format!("keychain add: {status}"));
      }
    }
    Ok(())
  }

  pub fn get(reference: &str) -> Result<Option<String>, String> {
    let service = CFString::from(SERVICE);
    let account = CFString::from(reference);
    unsafe {
      let mut dict = base_query(&service, &account);
      dict.set(kSecReturnData as *const c_void, kCFBooleanTrue as CFTypeRef);
      dict.set(
        kSecMatchLimit as *const c_void,
        kSecMatchLimitOne as *const c_void,
      );
      let mut result: CFTypeRef = ptr::null();
      let status = SecItemCopyMatching(dict.as_concrete_TypeRef(), &mut result);
      if status == ERR_SEC_ITEM_NOT_FOUND {
        return Ok(None);
      }
      if status != 0 {
        return Err(format!("keychain read: {status}"));
      }
      let data =
        CFData::wrap_under_create_rule(result as *const core_foundation_sys::data::__CFData);
      String::from_utf8(data.bytes().to_vec())
        .map(Some)
        .map_err(|e| e.to_string())
    }
  }

  pub fn delete(reference: &str) -> Result<(), String> {
    let service = CFString::from(SERVICE);
    let account = CFString::from(reference);
    unsafe {
      let dict = base_query(&service, &account);
      let status = SecItemDelete(dict.as_concrete_TypeRef());
      if status != 0 && status != ERR_SEC_ITEM_NOT_FOUND {
        return Err(format!("keychain delete: {status}"));
      }
    }
    Ok(())
  }
}

/// Other platforms keep the keyring crate's native backend.
#[cfg(not(target_os = "macos"))]
mod keyring_keys {
  const SERVICE: &str = "katcpt";

  pub fn set(reference: &str, secret: &str) -> Result<(), String> {
    keyring::Entry::new(SERVICE, reference)
      .and_then(|entry| entry.set_password(secret))
      .map_err(|e| e.to_string())
  }

  pub fn get(reference: &str) -> Result<Option<String>, String> {
    let entry =
      keyring::Entry::new(SERVICE, reference).map_err(|e| e.to_string())?;
    match entry.get_password() {
      Ok(secret) => Ok(Some(secret)),
      Err(keyring::Error::NoEntry) => Ok(None),
      Err(e) => Err(e.to_string()),
    }
  }

  pub fn delete(reference: &str) -> Result<(), String> {
    let entry =
      keyring::Entry::new(SERVICE, reference).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
      Ok(()) => Ok(()),
      Err(keyring::Error::NoEntry) => Ok(()),
      Err(e) => Err(e.to_string()),
    }
  }
}

#[cfg(target_os = "macos")]
use macos_keys as secrets;
#[cfg(not(target_os = "macos"))]
use keyring_keys as secrets;

/// Secrets live in the OS keychain, never in the YAML or a transcript; the
/// document holds only the reference these commands resolve.
///
/// The keychain is the source of truth, but every read can ask the user to
/// allow it, and a dev rebuild looks like a new application to the system.
/// One process therefore reads each reference once and keeps the value for
/// the rest of the run; writes and removals keep that copy in step.
static SECRET_CACHE: std::sync::OnceLock<
  std::sync::Mutex<std::collections::HashMap<String, String>>,
> = std::sync::OnceLock::new();

fn secret_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, String>> {
  SECRET_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

pub(crate) fn read_secret(reference: &str) -> Result<Option<String>, String> {
  // One lock covers the cache and the read: two commands asking for the same
  // key cannot both miss and prompt the user.
  let mut cache = secret_cache().lock().map_err(|e| e.to_string())?;
  if let Some(cached) = cache.get(reference) {
    return Ok(Some(cached.clone()));
  }
  let value = secrets::get(reference)?;
  if let Some(secret) = &value {
    cache.insert(reference.to_string(), secret.clone());
  }
  Ok(value)
}

#[tauri::command(async)]
pub(crate) fn set_secret(reference: String, secret: String) -> Result<(), String> {
  safe_name(&reference)?;
  secrets::set(&reference, &secret)?;
  secret_cache()
    .lock()
    .map_err(|e| e.to_string())?
    .insert(reference, secret);
  Ok(())
}

/// A stored key never leaves Rust in full. The settings field gets a hint that
/// keeps a recognizable prefix and the last two characters; short secrets
/// expose nothing.
fn mask_secret(secret: &str) -> String {
  let chars: Vec<char> = secret.chars().collect();
  if chars.len() < 11 {
    return "••••".to_string();
  }
  let prefix_len = chars
    .iter()
    .take(8)
    .position(|c| *c == '-' || *c == '_')
    .map(|index| index + 1)
    .unwrap_or(4);
  let prefix: String = chars.iter().take(prefix_len).collect();
  let tail: String = chars.iter().skip(chars.len() - 2).collect();
  format!("{prefix}…{tail}")
}

/// The key field only needs to know whether a key is stored.
#[tauri::command(async)]
pub(crate) fn has_secret(reference: String) -> Result<bool, String> {
  safe_name(&reference)?;
  read_secret(&reference).map(|value| value.is_some())
}

/// A masked prefix + tail for the settings field. The full key stays in Rust.
#[tauri::command(async)]
pub(crate) fn secret_hint(reference: String) -> Result<Option<String>, String> {
  safe_name(&reference)?;
  Ok(read_secret(&reference)?.map(|value| mask_secret(&value)))
}

/// The runtime resolves a reference to the key itself for one request.
#[tauri::command(async)]
pub(crate) fn get_secret(reference: String) -> Result<Option<String>, String> {
  safe_name(&reference)?;
  read_secret(&reference)
}

#[tauri::command(async)]
pub(crate) fn remove_secret(reference: String) -> Result<(), String> {
  safe_name(&reference)?;
  secrets::delete(&reference)?;
  secret_cache()
    .lock()
    .map_err(|e| e.to_string())?
    .remove(&reference);
  Ok(())
}

/// Keychain selftest, run manually in two phases across a rebuild so the
/// reading binary has a different identity than the writing one — the exact
/// case that used to prompt for the login password:
///   KATCPT_KEYCHAIN_SELFTEST=write cargo test --lib -- --ignored
///   touch src/secrets.rs
///   KATCPT_KEYCHAIN_SELFTEST=read  cargo test --lib -- --ignored
#[cfg(all(test, target_os = "macos"))]
mod keychain_selftest {
  const REF: &str = "katcpt-selftest";

  #[test]
  #[ignore]
  fn any_app_acl_survives_a_new_binary_identity() {
    match std::env::var("KATCPT_KEYCHAIN_SELFTEST").as_deref() {
      Ok("write") => {
        super::secrets::set(REF, "selftest-secret").expect("set");
        assert_eq!(
          super::secrets::get(REF).expect("get"),
          Some("selftest-secret".to_string())
        );
      }
      Ok("read") => {
        assert_eq!(
          super::secrets::get(REF).expect("get across identities"),
          Some("selftest-secret".to_string())
        );
        super::secrets::delete(REF).expect("delete");
      }
      _ => panic!("set KATCPT_KEYCHAIN_SELFTEST=write or read"),
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn key_hints_keep_a_prefix_and_last_two() {
    assert_eq!(mask_secret("sk-1234567890abcd"), "sk-…cd");
    assert_eq!(mask_secret("AIzaSy1234567890"), "AIza…90");
    assert_eq!(mask_secret("gsk_1234567890"), "gsk_…90");
    assert_eq!(mask_secret("short-key"), "••••");
  }
}
