//! Shared atomic file replacement: write a unique sibling temporary file,
//! sync it, then rename it over the target.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Replace `path` atomically via a freshly created sibling temp file and
/// rename, never touching `<name>.tmp` or following a pre-planted symlink.
pub(crate) fn atomic_write(path: &Path, contents: &[u8]) -> Result<(), String> {
  if let Some(dir) = path.parent().filter(|dir| !dir.as_os_str().is_empty()) {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  }
  let mut opened = None;
  for _ in 0..64 {
    let count = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let candidate: PathBuf = path.with_file_name(format!(".tmp-{}-{count}", std::process::id()));
    match OpenOptions::new()
      .write(true)
      .create_new(true)
      .open(&candidate)
    {
      Ok(file) => {
        opened = Some((file, candidate));
        break;
      }
      Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
      Err(error) => return Err(error.to_string()),
    }
  }
  let Some((mut file, temp)) = opened else {
    return Err("could not create a unique temporary file".into());
  };

  let written = file
    .write_all(contents)
    .and_then(|_| file.flush())
    .and_then(|_| file.sync_all())
    .map_err(|e| e.to_string());
  drop(file);
  if let Err(error) = written {
    let _ = fs::remove_file(&temp);
    return Err(error);
  }
  if let Err(error) = fs::rename(&temp, path) {
    let _ = fs::remove_file(&temp);
    return Err(error.to_string());
  }
  sync_parent_dir(path);
  Ok(())
}

/// Flush a directory entry after rename or move so a crash cannot lose the
/// rename even when the file contents were already synced. Best effort on
/// platforms/filesystems that refuse directory fsync.
pub(crate) fn sync_parent_dir(path: &Path) {
  if let Some(dir) = path.parent() {
    #[cfg(unix)]
    if let Ok(handle) = fs::File::open(dir) {
      let _ = handle.sync_all();
    }
    #[cfg(not(unix))]
    let _ = dir;
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::sync::{Arc, Barrier};

  fn test_dir(label: &str) -> PathBuf {
    let count = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
      "katcpt-atomic-test-{label}-{}-{count}",
      std::process::id()
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
  }

  #[test]
  fn atomic_write_succeeds_without_touching_dot_tmp_or_leaving_temps() {
    let dir = test_dir("existing-tmp");
    let target = dir.join("note.txt");
    let user_tmp = dir.join("note.txt.tmp");
    fs::write(&user_tmp, b"user backup").unwrap();

    atomic_write(&target, b"first").unwrap();
    assert_eq!(fs::read(&target).unwrap(), b"first");
    assert_eq!(fs::read(&user_tmp).unwrap(), b"user backup");

    atomic_write(&target, b"second version").unwrap();
    assert_eq!(fs::read(&target).unwrap(), b"second version");
    assert_eq!(fs::read(&user_tmp).unwrap(), b"user backup");

    #[cfg(unix)]
    {
      let victim = dir.join("victim.txt");
      fs::write(&victim, b"victim").unwrap();
      let planted = dir.join("linked.txt.tmp");
      std::os::unix::fs::symlink(&victim, &planted).unwrap();
      atomic_write(&dir.join("linked.txt"), b"safe").unwrap();
      assert_eq!(fs::read(&victim).unwrap(), b"victim");
      assert!(
        fs::symlink_metadata(&planted)
          .unwrap()
          .file_type()
          .is_symlink()
      );
    }

    let mut names: Vec<String> = fs::read_dir(&dir)
      .unwrap()
      .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
      .collect();
    names.sort();
    let expected: Vec<&str> = if cfg!(unix) {
      vec![
        "linked.txt",
        "linked.txt.tmp",
        "note.txt",
        "note.txt.tmp",
        "victim.txt",
      ]
    } else {
      vec!["note.txt", "note.txt.tmp"]
    };
    assert_eq!(names, expected);

    fs::remove_dir_all(&dir).ok();
  }

  #[test]
  fn concurrent_atomic_writes_all_succeed_with_one_winner() {
    let dir = test_dir("concurrent");
    let target = Arc::new(dir.join("shared.txt"));
    let barrier = Arc::new(Barrier::new(8));
    let payloads: Vec<Vec<u8>> = (0..8)
      .map(|i| format!("payload-{i}-{}", "x".repeat(i * 500)).into_bytes())
      .collect();

    let handles: Vec<_> = payloads
      .iter()
      .cloned()
      .map(|bytes| {
        let target = Arc::clone(&target);
        let barrier = Arc::clone(&barrier);
        std::thread::spawn(move || {
          barrier.wait();
          atomic_write(&target, &bytes)
        })
      })
      .collect();
    for handle in handles {
      handle.join().unwrap().unwrap();
    }

    let final_bytes = fs::read(target.as_path()).unwrap();
    assert!(payloads.contains(&final_bytes));
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);

    fs::remove_dir_all(&dir).ok();
  }
}
