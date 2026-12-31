//! Secrets: one random master key in the OS keychain unlocks an AES-256-GCM
//! encrypted file (`secrets.enc`) in the data dir, so one keychain prompt per
//! run covers every secret. Dev uses its own keychain service and data dir,
//! fully separate from release. The macOS backend keeps the Security-framework
//! access-list pattern for the single master item; keyring serves elsewhere.

use crate::{atomic_write, data_dir, safe_name};
use aes_gcm::aead::{Aead, AeadCore, KeyInit};
use aes_gcm::Aes256Gcm;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use rand::RngCore;
use rand::rngs::OsRng;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

const SECRETS_FILE: &str = "secrets.enc";
const MASTER_ACCOUNT: &str = "master-key";
/// The old per-item store used this service; release adopts its items once.
const LEGACY_SERVICE: &str = "katcpt";

fn service_for_identifier(identifier: &str) -> &'static str {
  // Match data_dir's identifier boundary so `tauri dev --release` (dev
  // identifier, release profile) never uses the release master key.
  if identifier.ends_with(".dev") {
    "katcpt-dev"
  } else {
    LEGACY_SERVICE
  }
}

fn service(app: &tauri::AppHandle) -> &'static str {
  service_for_identifier(&app.config().identifier)
}

/// The keychain only holds the master key now; the trait lets tests swap a
/// fake in for the real Security-framework/keyring backends.
trait Keychain {
  fn get(&self, service: &str, account: &str) -> Result<Option<String>, String>;
  fn set(&self, service: &str, account: &str, value: &str) -> Result<(), String>;
  fn delete(&self, service: &str, account: &str) -> Result<(), String>;
  /// Every (account, value) pair under a service; platforms without
  /// enumeration return an empty list and migration adopts items on read.
  fn enumerate(&self, service: &str) -> Result<Vec<(String, String)>, String>;
}

/// macOS: the master item lives in the login keychain with an access list
/// that trusts this app, so another application cannot read it silently. An
/// ad-hoc dev build gets a new signature every compile, which the system
/// treats as a new application; the pinned dev identity and the in-process
/// cache keep that to one prompt per run.
#[cfg(target_os = "macos")]
mod macos_keys {
  use core_foundation::base::{CFRelease, CFTypeRef, TCFType};
  use core_foundation::boolean::kCFBooleanTrue;
  use core_foundation::data::CFData;
  use core_foundation::dictionary::CFMutableDictionary;
  use core_foundation::string::{CFString, CFStringRef};
  use core_foundation_sys::array::{
    CFArrayCreate, CFArrayGetCount, CFArrayGetValueAtIndex, CFArrayRef,
    kCFTypeArrayCallBacks,
  };
  use core_foundation_sys::base::kCFAllocatorDefault;
  use core_foundation_sys::dictionary::{CFDictionaryGetValue, CFDictionaryRef};
  use security_framework_sys::item::{
    kSecAttrAccount, kSecAttrService, kSecClass, kSecClassGenericPassword,
    kSecMatchLimit, kSecMatchLimitAll, kSecReturnAttributes, kSecReturnData,
    kSecValueData,
  };
  use std::os::raw::{c_char, c_void};
  use std::ptr;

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

  pub struct MacKeychain;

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

  impl super::Keychain for MacKeychain {
    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
      let service = CFString::from(service);
      let account = CFString::from(account);
      let value = CFData::from_buffer(value.as_bytes());
      unsafe {
        // Update in place so the item keeps its access list: a grant the user
        // already gave must survive a rewrite, and only a missing item is new.
        let query = base_query(&service, &account);
        let mut changes = CFMutableDictionary::new();
        changes.set(
          kSecValueData as *const c_void,
          value.as_concrete_TypeRef() as *const c_void,
        );
        let status =
          SecItemUpdate(query.as_concrete_TypeRef(), changes.as_concrete_TypeRef());
        if status == 0 {
          return Ok(());
        }
        if status != ERR_SEC_ITEM_NOT_FOUND {
          return Err(format!("keychain update: {status}"));
        }

        // A NULL path means "this process", not "any application": the access
        // list trusts KatCPT alone.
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

    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
      let service = CFString::from(service);
      let account = CFString::from(account);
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

    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
      let service = CFString::from(service);
      let account = CFString::from(account);
      unsafe {
        let dict = base_query(&service, &account);
        let status = SecItemDelete(dict.as_concrete_TypeRef());
        if status != 0 && status != ERR_SEC_ITEM_NOT_FOUND {
          return Err(format!("keychain delete: {status}"));
        }
      }
      Ok(())
    }

    fn enumerate(&self, service: &str) -> Result<Vec<(String, String)>, String> {
      let service_cf = CFString::from(service);
      unsafe {
        let mut dict = CFMutableDictionary::new();
        dict.set(
          kSecClass as *const c_void,
          kSecClassGenericPassword as *const c_void,
        );
        dict.set(
          kSecAttrService as *const c_void,
          service_cf.as_concrete_TypeRef() as *const c_void,
        );
        dict.set(kSecReturnAttributes as *const c_void, kCFBooleanTrue as CFTypeRef);
        dict.set(
          kSecMatchLimit as *const c_void,
          kSecMatchLimitAll as *const c_void,
        );
        // macOS rejects kSecReturnData together with kSecMatchLimitAll
        // (errSecParam, -50); list attributes only, then read each item
        // through the single-item path below.
        let mut result: CFTypeRef = ptr::null();
        let status = SecItemCopyMatching(dict.as_concrete_TypeRef(), &mut result);
        if status == ERR_SEC_ITEM_NOT_FOUND {
          return Ok(Vec::new());
        }
        if status != 0 {
          return Err(format!("keychain enumerate: {status}"));
        }
        let items = result as CFArrayRef;
        let mut accounts = Vec::new();
        for index in 0..CFArrayGetCount(items) {
          let item = CFArrayGetValueAtIndex(items, index) as CFDictionaryRef;
          let account =
            CFDictionaryGetValue(item, kSecAttrAccount as *const c_void) as CFStringRef;
          // An item without an account carries no secret to migrate.
          if account.is_null() {
            continue;
          }
          accounts.push(CFString::wrap_under_get_rule(account).to_string());
        }
        CFRelease(items as CFTypeRef);
        let mut out = Vec::new();
        for account in accounts {
          match self.get(service, &account) {
            Ok(Some(secret)) => out.push((account, secret)),
            // Deleted between the listing and the read; nothing to adopt.
            Ok(None) => {}
            Err(e) => return Err(format!("legacy item {account}: {e}")),
          }
        }
        Ok(out)
      }
    }
  }
}

/// Other platforms keep the keyring crate's native backend for the master
/// item. keyring v3 exposes no cross-platform enumeration, so the old
/// per-item entries cannot be listed here; migration adopts each one lazily
/// on its first read instead (see `adopt_legacy`), which loses nothing.
#[cfg(not(target_os = "macos"))]
mod keyring_keys {
  pub struct KeyringKeychain;

  impl super::Keychain for KeyringKeychain {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
      let entry = keyring::Entry::new(service, account).map_err(|e| e.to_string())?;
      match entry.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
      }
    }

    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
      keyring::Entry::new(service, account)
        .and_then(|entry| entry.set_password(value))
        .map_err(|e| e.to_string())
    }

    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
      let entry = keyring::Entry::new(service, account).map_err(|e| e.to_string())?;
      match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
      }
    }

    fn enumerate(&self, _service: &str) -> Result<Vec<(String, String)>, String> {
      Ok(Vec::new())
    }
  }
}

#[cfg(target_os = "macos")]
use macos_keys::MacKeychain as Backend;
#[cfg(not(target_os = "macos"))]
use keyring_keys::KeyringKeychain as Backend;

fn keychain() -> &'static dyn Keychain {
  &Backend
}

/// File layout: magic, a fresh random 12-byte nonce, then the GCM ciphertext
/// (tag included); the plaintext is the JSON reference→secret map.
const FILE_MAGIC: &[u8; 4] = b"KCS1";
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;

fn encrypt(key: &[u8; 32], secrets: &HashMap<String, String>) -> Result<Vec<u8>, String> {
  let plaintext = serde_json::to_vec(secrets).map_err(|e| e.to_string())?;
  let cipher = Aes256Gcm::new(key.into());
  let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
  let ciphertext = cipher
    .encrypt(&nonce, plaintext.as_slice())
    .map_err(|e| e.to_string())?;
  let mut bytes = Vec::with_capacity(FILE_MAGIC.len() + NONCE_LEN + ciphertext.len());
  bytes.extend_from_slice(FILE_MAGIC);
  bytes.extend_from_slice(&nonce);
  bytes.extend_from_slice(&ciphertext);
  Ok(bytes)
}

fn decrypt(key: &[u8; 32], bytes: &[u8]) -> Result<HashMap<String, String>, String> {
  if bytes.len() < FILE_MAGIC.len() + NONCE_LEN + TAG_LEN || &bytes[..4] != FILE_MAGIC {
    return Err("secrets.enc is not a KatCPT secrets file".to_string());
  }
  let (nonce, ciphertext) = bytes[FILE_MAGIC.len()..].split_at(NONCE_LEN);
  let plaintext = Aes256Gcm::new(key.into())
    .decrypt(aes_gcm::Nonce::from_slice(nonce), ciphertext)
    .map_err(|_| {
      "secrets.enc does not match the master key (wrong key or damaged file)".to_string()
    })?;
  serde_json::from_slice(&plaintext).map_err(|e| e.to_string())
}

/// Decode the stored master key, or mint a random one when the item is
/// absent. A corrupt stored value is an error, never a regeneration: a fresh
/// key would orphan the encrypted file.
fn master_key(stored: Option<String>) -> Result<([u8; 32], bool), String> {
  let Some(encoded) = stored else {
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    return Ok((key, true));
  };
  let bytes = BASE64
    .decode(encoded.trim())
    .map_err(|_| "master key item is not valid base64".to_string())?;
  let key: [u8; 32] = bytes
    .try_into()
    .map_err(|_| "master key item must hold 32 bytes".to_string())?;
  Ok((key, false))
}

/// The unlocked state of one run: the master key and the decrypted map are
/// read once and kept for the rest of the process, so one keychain prompt
/// covers every command.
#[derive(Default)]
struct Store {
  key: Option<[u8; 32]>,
  secrets: Option<HashMap<String, String>>,
}

static STORE: OnceLock<Mutex<Store>> = OnceLock::new();

fn store() -> &'static Mutex<Store> {
  STORE.get_or_init(|| Mutex::new(Store::default()))
}

fn persist(
  dir: &Path,
  key: &[u8; 32],
  secrets: &HashMap<String, String>,
) -> Result<(), String> {
  let bytes = encrypt(key, secrets)?;
  atomic_write(&dir.join(SECRETS_FILE), &bytes)
}

/// Unlock and load on first use. When the file is missing, release adopts the
/// old per-item keychain store once: the encrypted file is written before any
/// old item is deleted, so a failure at any step loses nothing. Dev starts
/// fresh and never touches the release service.
fn ensure_loaded(
  store: &mut Store,
  dir: &Path,
  kc: &dyn Keychain,
  migrate_legacy: bool,
  service_name: &str,
) -> Result<(), String> {
  if store.key.is_none() {
    let (key, fresh) = master_key(kc.get(service_name, MASTER_ACCOUNT)?)?;
    if fresh {
      kc.set(service_name, MASTER_ACCOUNT, &BASE64.encode(key))?;
    }
    store.key = Some(key);
  }
  if store.secrets.is_none() {
    let key = store.key.expect("unlocked");
    let map = match fs::read(dir.join(SECRETS_FILE)) {
      Ok(bytes) => decrypt(&key, &bytes)?,
      Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
        let legacy = if migrate_legacy {
          kc.enumerate(LEGACY_SERVICE)?
        } else {
          Vec::new()
        };
        let mut map = HashMap::new();
        for (account, secret) in &legacy {
          if account != MASTER_ACCOUNT {
            map.entry(account.clone()).or_insert_with(|| secret.clone());
          }
        }
        persist(dir, &key, &map)?;
        // Cleanup is best-effort only: the file already holds every secret.
        for (account, _) in &legacy {
          if account != MASTER_ACCOUNT {
            let _ = kc.delete(LEGACY_SERVICE, account);
          }
        }
        map
      }
      Err(e) => return Err(e.to_string()),
    };
    store.secrets = Some(map);
  }
  Ok(())
}

/// Where enumeration is impossible (keyring), a read that misses the file
/// adopts the one legacy item it asked for; release only, so dev never reads
/// the release service. The file is written before the old item is deleted.
fn adopt_legacy(
  store: &mut Store,
  dir: &Path,
  kc: &dyn Keychain,
  reference: &str,
  legacy_enabled: bool,
) -> Result<Option<String>, String> {
  if !legacy_enabled {
    return Ok(None);
  }
  let Some(secret) = kc.get(LEGACY_SERVICE, reference)? else {
    return Ok(None);
  };
  let key = store.key.expect("unlocked");
  let map = store.secrets.as_mut().expect("loaded");
  map.insert(reference.to_string(), secret.clone());
  persist(dir, &key, map)?;
  let _ = kc.delete(LEGACY_SERVICE, reference);
  Ok(Some(secret))
}

/// References arrive from the web layer; the master-key account is reserved
/// so no command can ever surface the master key itself as a secret.
fn check_reference(reference: &str) -> Result<(), String> {
  safe_name(reference)?;
  if reference == MASTER_ACCOUNT {
    return Err("reserved secret reference".to_string());
  }
  Ok(())
}

/// Legacy adoption belongs to the real release identifier only: a
/// `tauri dev --release` run still carries the dev identifier and must not
/// pull the shared old store into the dev data dir.
fn legacy_enabled(app: &tauri::AppHandle) -> bool {
  !cfg!(debug_assertions) && !app.config().identifier.ends_with(".dev")
}

fn with_store<T>(
  app: &tauri::AppHandle,
  f: impl FnOnce(&mut Store, &Path, &dyn Keychain) -> Result<T, String>,
) -> Result<T, String> {
  let dir = data_dir(app)?;
  // One lock covers unlock, read and write: two commands asking for the same
  // key cannot both miss and prompt the user.
  let mut store = store().lock().map_err(|e| e.to_string())?;
  let kc = keychain();
  ensure_loaded(&mut store, &dir, kc, legacy_enabled(app), service(app))?;
  f(&mut store, &dir, kc)
}

/// Secrets never live in the YAML or a transcript; the document holds only
/// the reference these commands resolve against the encrypted file.
pub(crate) fn read_secret(
  app: &tauri::AppHandle,
  reference: &str,
) -> Result<Option<String>, String> {
  check_reference(reference)?;
  with_store(app, |store, dir, kc| {
    if let Some(secret) = store.secrets.as_ref().expect("loaded").get(reference) {
      return Ok(Some(secret.clone()));
    }
    adopt_legacy(store, dir, kc, reference, legacy_enabled(app))
  })
}

#[tauri::command(async)]
pub(crate) fn set_secret(
  app: tauri::AppHandle,
  reference: String,
  secret: String,
) -> Result<(), String> {
  check_reference(&reference)?;
  with_store(&app, |store, dir, _| {
    let key = store.key.expect("unlocked");
    let mut next = store.secrets.clone().expect("loaded");
    next.insert(reference, secret);
    // The cache moves only after the file is safely on disk.
    persist(dir, &key, &next)?;
    store.secrets = Some(next);
    Ok(())
  })
}

/// Settings fields only request this masked hint (prefix + last two); runtime
/// request paths resolve full keys through get_secret in the webview.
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
pub(crate) fn has_secret(app: tauri::AppHandle, reference: String) -> Result<bool, String> {
  read_secret(&app, &reference).map(|value| value.is_some())
}

/// A masked prefix + tail for the settings field. The full key stays in Rust.
#[tauri::command(async)]
pub(crate) fn secret_hint(
  app: tauri::AppHandle,
  reference: String,
) -> Result<Option<String>, String> {
  Ok(read_secret(&app, &reference)?.map(|value| mask_secret(&value)))
}

/// The runtime resolves a reference to the key itself for one request.
#[tauri::command(async)]
pub(crate) fn get_secret(
  app: tauri::AppHandle,
  reference: String,
) -> Result<Option<String>, String> {
  read_secret(&app, &reference)
}

/// Copy a secret to a second reference without deleting the source: the
/// plaintext stays inside the locked store and the encrypted file is written
/// before the in-memory map moves, same as `set_secret`.
fn copy_secret_value(
  store: &mut Store,
  dir: &Path,
  kc: &dyn Keychain,
  legacy_on: bool,
  from: &str,
  to: &str,
) -> Result<bool, String> {
  check_reference(from)?;
  check_reference(to)?;
  let existing = store
    .secrets
    .as_ref()
    .expect("loaded")
    .get(from)
    .cloned();
  let secret = match existing {
    Some(value) => value,
    None => match adopt_legacy(store, dir, kc, from, legacy_on)? {
      Some(value) => value,
      None => return Ok(false),
    },
  };
  if from == to {
    return Ok(true);
  }
  let key = store.key.expect("unlocked");
  let mut next = store.secrets.clone().expect("loaded");
  next.insert(to.to_string(), secret);
  persist(dir, &key, &next)?;
  store.secrets = Some(next);
  Ok(true)
}

#[tauri::command(async)]
pub(crate) fn copy_secret(
  app: tauri::AppHandle,
  from_reference: String,
  to_reference: String,
) -> Result<bool, String> {
  with_store(&app, |store, dir, kc| {
    copy_secret_value(
      store,
      dir,
      kc,
      legacy_enabled(&app),
      &from_reference,
      &to_reference,
    )
  })
}

#[tauri::command(async)]
pub(crate) fn remove_secret(app: tauri::AppHandle, reference: String) -> Result<(), String> {
  check_reference(&reference)?;
  with_store(&app, |store, dir, kc| {
    let key = store.key.expect("unlocked");
    let mut next = store.secrets.clone().expect("loaded");
    if next.remove(&reference).is_some() {
      persist(dir, &key, &next)?;
      store.secrets = Some(next);
    }
    // A not-yet-adopted legacy item must not resurrect on the next read.
    if legacy_enabled(&app) {
      let _ = kc.delete(LEGACY_SERVICE, &reference);
    }
    Ok(())
  })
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
  fn item_acl_survives_a_new_binary_identity() {
    let kc = super::keychain();
    let service = if cfg!(debug_assertions) {
      "katcpt-dev"
    } else {
      super::LEGACY_SERVICE
    };
    match std::env::var("KATCPT_KEYCHAIN_SELFTEST").as_deref() {
      Ok("write") => {
        kc.set(service, REF, "selftest-secret").expect("set");
        assert_eq!(
          kc.get(service, REF).expect("get"),
          Some("selftest-secret".to_string())
        );
      }
      Ok("read") => {
        assert_eq!(
          kc.get(service, REF).expect("get across identities"),
          Some("selftest-secret".to_string())
        );
        kc.delete(service, REF).expect("delete");
      }
      _ => panic!("set KATCPT_KEYCHAIN_SELFTEST=write or read"),
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  const TEST_SERVICE: &str = "katcpt-test-release-master";
  const DEV_TEST_SERVICE: &str = "katcpt-test-dev-master";
  use std::sync::atomic::{AtomicUsize, Ordering};

  #[test]
  fn key_hints_keep_a_prefix_and_last_two() {
    assert_eq!(mask_secret("sk-1234567890abcd"), "sk-…cd");
    assert_eq!(mask_secret("AIzaSy1234567890"), "AIza…90");
    assert_eq!(mask_secret("gsk_1234567890"), "gsk_…90");
    assert_eq!(mask_secret("short-key"), "••••");
  }

  #[test]
  fn secrets_round_trip_through_the_encrypted_file() {
    let key = [7u8; 32];
    let mut map = HashMap::new();
    map.insert(
      "provider-default-openai".to_string(),
      "sk-αβ-1234567890".to_string(),
    );
    map.insert("empty".to_string(), String::new());
    let bytes = encrypt(&key, &map).unwrap();
    assert_eq!(decrypt(&key, &bytes).unwrap(), map);
    // A fresh nonce per write: the same plaintext never repeats bytes.
    assert_ne!(bytes, encrypt(&key, &map).unwrap());
    let empty = encrypt(&key, &HashMap::new()).unwrap();
    assert!(decrypt(&key, &empty).unwrap().is_empty());
  }

  #[test]
  fn decrypt_rejects_a_wrong_key_or_a_damaged_file() {
    let key = [7u8; 32];
    let mut map = HashMap::new();
    map.insert("provider-default-openai".to_string(), "sk-secret".to_string());
    let bytes = encrypt(&key, &map).unwrap();
    assert!(decrypt(&[8u8; 32], &bytes).is_err());
    let mut tampered = bytes.clone();
    let last = tampered.len() - 1;
    tampered[last] ^= 1;
    assert!(decrypt(&key, &tampered).is_err());
    assert!(decrypt(&key, &bytes[..bytes.len() - 1]).is_err());
    assert!(decrypt(&key, &bytes[..10]).is_err());
    assert!(decrypt(&key, b"not a secrets file at all").is_err());
  }

  #[test]
  fn the_master_key_is_reused_and_corruption_never_regenerates_it() {
    let (key, fresh) = master_key(None).unwrap();
    assert!(fresh);
    assert_ne!(master_key(None).unwrap().0, key);
    let (again, fresh) = master_key(Some(BASE64.encode(key))).unwrap();
    assert!(!fresh);
    assert_eq!(again, key);
    // A corrupt item must error, not mint a key that orphans the file.
    assert!(master_key(Some("not base64!!".to_string())).is_err());
    assert!(master_key(Some(BASE64.encode([0u8; 16]))).is_err());
  }

  #[test]
  fn master_service_follows_bundle_identifier_not_compilation_profile() {
    assert_eq!(service_for_identifier("com.katcpt.desktop"), "katcpt");
    assert_eq!(service_for_identifier("com.katcpt.desktop.dev"), "katcpt-dev");
    assert_eq!(service_for_identifier("com.example.other"), "katcpt");
  }

  #[test]
  fn the_master_account_is_not_a_secret_reference() {
    assert!(check_reference(MASTER_ACCOUNT).is_err());
    assert!(check_reference("../escape").is_err());
    assert!(check_reference("provider-default-openai").is_ok());
  }

  /// In-memory keychain with a read counter, so tests pin the one-prompt-per-
  /// run contract and the migration order without touching the OS store.
  #[derive(Default)]
  struct FakeKeychain {
    items: Mutex<HashMap<(String, String), String>>,
    gets: AtomicUsize,
    enumerate_fail: bool,
    no_enumeration: bool,
  }

  impl Keychain for FakeKeychain {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
      self.gets.fetch_add(1, Ordering::SeqCst);
      Ok(
        self
          .items
          .lock()
          .unwrap()
          .get(&(service.to_string(), account.to_string()))
          .cloned(),
      )
    }

    fn set(&self, service: &str, account: &str, value: &str) -> Result<(), String> {
      self.items.lock().unwrap().insert(
        (service.to_string(), account.to_string()),
        value.to_string(),
      );
      Ok(())
    }

    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
      self
        .items
        .lock()
        .unwrap()
        .remove(&(service.to_string(), account.to_string()));
      Ok(())
    }

    fn enumerate(&self, service: &str) -> Result<Vec<(String, String)>, String> {
      if self.enumerate_fail {
        return Err("denied".to_string());
      }
      if self.no_enumeration {
        return Ok(Vec::new());
      }
      Ok(
        self
          .items
          .lock()
          .unwrap()
          .iter()
          .filter(|((s, _), _)| s == service)
          .map(|((_, a), v)| (a.clone(), v.clone()))
          .collect(),
      )
    }
  }

  #[test]
  fn first_unlock_migrates_legacy_items_and_caches_the_master_key() {
    let dir = tempfile::tempdir().unwrap();
    let kc = FakeKeychain::default();
    kc.set(LEGACY_SERVICE, "provider-default-openai", "sk-old-1").unwrap();
    kc.set(LEGACY_SERVICE, "connect-default-github", "ghp_old").unwrap();
    let mut store = Store::default();
    ensure_loaded(&mut store, dir.path(), &kc, true, TEST_SERVICE).unwrap();
    let map = store.secrets.as_ref().unwrap();
    assert_eq!(map.get("provider-default-openai").unwrap(), "sk-old-1");
    assert_eq!(map.get("connect-default-github").unwrap(), "ghp_old");
    // The old items go only after the file holds them; the master stays.
    assert!(kc.get(LEGACY_SERVICE, "provider-default-openai").unwrap().is_none());
    assert!(kc.get(TEST_SERVICE, MASTER_ACCOUNT).unwrap().is_some());
    assert!(dir.path().join(SECRETS_FILE).exists());
    let gets = kc.gets.load(Ordering::SeqCst);
    // A second command in the same run never touches the keychain again.
    ensure_loaded(&mut store, dir.path(), &kc, true, TEST_SERVICE).unwrap();
    assert_eq!(kc.gets.load(Ordering::SeqCst), gets);
    // A restart reads the master key once and decrypts the migrated file.
    let mut restarted = Store::default();
    ensure_loaded(&mut restarted, dir.path(), &kc, true, TEST_SERVICE).unwrap();
    assert_eq!(kc.gets.load(Ordering::SeqCst), gets + 1);
    assert_eq!(restarted.secrets, store.secrets);
  }

  #[test]
  fn copy_secret_keeps_source_and_writes_destination_durably() {
    let dir = tempfile::tempdir().unwrap();
    let kc = FakeKeychain::default();
    kc.set(LEGACY_SERVICE, "provider-a-openai", "sk-gift-123456").unwrap();
    let mut store = Store::default();
    ensure_loaded(&mut store, dir.path(), &kc, true, TEST_SERVICE).unwrap();
    assert!(store
      .secrets
      .as_ref()
      .unwrap()
      .contains_key("provider-a-openai"));

    // A missing source copies nothing and never creates the target ref.
    assert!(!copy_secret_value(
      &mut store,
      dir.path(),
      &kc,
      false,
      "missing-ref",
      "provider-b-openai",
    )
    .unwrap());
    assert!(!store
      .secrets
      .as_ref()
      .unwrap()
      .contains_key("provider-b-openai"));

    assert!(copy_secret_value(
      &mut store,
      dir.path(),
      &kc,
      false,
      "provider-a-openai",
      "provider-b-openai",
    )
    .unwrap());
    assert!(copy_secret_value(
      &mut store,
      dir.path(),
      &kc,
      false,
      "provider-a-openai",
      "provider-a-openai",
    )
    .unwrap());
    assert!(copy_secret_value(
      &mut store,
      dir.path(),
      &kc,
      false,
      "master-key",
      "provider-b-openai",
    )
    .is_err());
    assert!(copy_secret_value(
      &mut store,
      dir.path(),
      &kc,
      false,
      "provider-a-openai",
      "../bad",
    )
    .is_err());

    let map = store.secrets.as_ref().unwrap();
    assert_eq!(map.get("provider-a-openai").unwrap(), "sk-gift-123456");
    assert_eq!(map.get("provider-b-openai").unwrap(), "sk-gift-123456");
    let key = store.key.unwrap();
    let on_disk =
      decrypt(&key, &fs::read(dir.path().join(SECRETS_FILE)).unwrap()).unwrap();
    assert_eq!(&on_disk, map);
  }

  #[test]
  fn a_failed_enumeration_keeps_every_legacy_item() {
    let dir = tempfile::tempdir().unwrap();
    let kc = FakeKeychain {
      enumerate_fail: true,
      ..Default::default()
    };
    kc.set(LEGACY_SERVICE, "provider-default-openai", "sk-old-1").unwrap();
    let mut store = Store::default();
    assert!(ensure_loaded(&mut store, dir.path(), &kc, true, TEST_SERVICE).is_err());
    assert!(!dir.path().join(SECRETS_FILE).exists());
    assert_eq!(
      kc.get(LEGACY_SERVICE, "provider-default-openai").unwrap(),
      Some("sk-old-1".to_string())
    );
  }

  #[test]
  fn a_miss_adopts_a_legacy_item_when_enumeration_is_empty() {
    let dir = tempfile::tempdir().unwrap();
    let kc = FakeKeychain {
      no_enumeration: true,
      ..Default::default()
    };
    kc.set(LEGACY_SERVICE, "search-default-exa", "exa-old").unwrap();
    kc.set(LEGACY_SERVICE, "connect-default-github", "ghp_old").unwrap();
    let mut store = Store::default();
    ensure_loaded(&mut store, dir.path(), &kc, true, TEST_SERVICE).unwrap();
    assert!(store.secrets.as_ref().unwrap().is_empty());
    let adopted = adopt_legacy(&mut store, dir.path(), &kc, "search-default-exa", true)
      .unwrap();
    assert_eq!(adopted.as_deref(), Some("exa-old"));
    assert!(kc.get(LEGACY_SERVICE, "search-default-exa").unwrap().is_none());
    // The file now carries it; a restart finds it without the legacy item.
    let mut restarted = Store::default();
    ensure_loaded(&mut restarted, dir.path(), &kc, true, TEST_SERVICE).unwrap();
    assert_eq!(
      restarted.secrets.as_ref().unwrap().get("search-default-exa").unwrap(),
      "exa-old"
    );
    // Dev uses its own service and data dir and never adopts release items.
    let dev_dir = tempfile::tempdir().unwrap();
    let mut dev = Store::default();
    ensure_loaded(&mut dev, dev_dir.path(), &kc, false, DEV_TEST_SERVICE).unwrap();
    assert!(
      adopt_legacy(&mut dev, dev_dir.path(), &kc, "connect-default-github", false)
        .unwrap()
        .is_none()
    );
    assert_eq!(
      kc.get(LEGACY_SERVICE, "connect-default-github").unwrap(),
      Some("ghp_old".to_string())
    );
  }

  /// Pins the macOS query shape: kSecReturnData combined with kSecMatchLimitAll
  /// is errSecParam (-50) there, so enumeration must list attributes and read
  /// each item singly. Runs against the real login keychain under a throwaway
  /// service; this process creates the items, so no prompt appears.
  #[cfg(target_os = "macos")]
  #[test]
  fn macos_enumerate_reads_back_items_it_created() {
    let kc = macos_keys::MacKeychain;
    let service = "katcpt-test-enumerate";
    kc.set(service, "item-a", "secret-a").unwrap();
    kc.set(service, "item-b", "secret-b").unwrap();
    let listed = kc.enumerate(service);
    // Clean up before asserting so a failure leaves no items behind.
    kc.delete(service, "item-a").unwrap();
    kc.delete(service, "item-b").unwrap();
    let mut listed = listed.unwrap();
    listed.sort();
    assert_eq!(
      listed,
      vec![
        ("item-a".to_string(), "secret-a".to_string()),
        ("item-b".to_string(), "secret-b".to_string()),
      ]
    );
    assert!(kc.enumerate(service).unwrap().is_empty());
  }
}