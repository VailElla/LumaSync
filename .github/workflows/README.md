# Verification

Pull requests and main pushes run four jobs. Linux exercises Rust, packaged WebAssembly, Swift and publication checks. Windows tests the CLI and shared studio from the packaged executable. Android builds a local-only unsigned APK without signing secrets. The Apple job builds the source-only iOS target and universal macOS disk image and runs the desktop smoke tests. Release signing for Android remains local.

See [build and verification commands](../../docs/architecture/CROSS-PLATFORM.md).
