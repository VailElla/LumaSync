# Four-platform architecture

This plan supersedes the SwiftUI-only shell in the [initial design](SWIFTUI-APP-STRUCTURE.md).
Windows, Android, macOS and iOS share a local HTML/CSS interface and a dependency-free JavaScript domain and transport layer. Native shells grant explicit device access. The Swift package remains a separately testable reference for Apple integrations. Both implementations follow the same specifications and test vectors.

- Windows uses a loopback-only desktop launcher with Web Bluetooth and Web Serial in a compatible browser.
- Android uses a local WebView and platform Bluetooth GATT.
- macOS and iOS use WKWebView and CoreBluetooth. iOS is a source build for personal deployment.
- Mock mode is the default. Device operations require explicit user selection. Never log, persist or transmit imported keys to a remote service.
- [Issue #2](https://github.com/VailElla/LumaSync/issues/2) tracks incomplete packet layouts, checksum scope and missing independent fixtures. Profile metadata does not establish hardware compatibility.
