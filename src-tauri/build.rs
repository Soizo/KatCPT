fn main() {
  // The macOS secret backend declares Security framework C symbols itself.
  #[cfg(target_os = "macos")]
  println!("cargo:rustc-link-lib=framework=Security");
  tauri_build::build()
}
