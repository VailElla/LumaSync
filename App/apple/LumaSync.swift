// SPDX-License-Identifier: Apache-2.0
import SwiftUI
import WebKit
#if os(macOS)
import UniformTypeIdentifiers
private let helper = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/lumasync")
#endif

@main
enum Entry {
  @MainActor static func main() {
    #if os(macOS)
    let args = CommandLine.arguments.dropFirst()
    if let first = args.first, !first.hasPrefix("-psn_"), !first.hasPrefix("-NS") {
      let cli = helper.path
      if FileManager.default.isExecutableFile(atPath: cli) {
        execv(cli, CommandLine.unsafeArgv)
      }
      fputs("Use the packaged app with its CLI helper.\n", stderr)
      exit(2)
    }
    #endif
    StudioApp.main()
  }
}

struct StudioApp: App {
  var body: some Scene {
    WindowGroup {
      StudioView()
        .preferredColorScheme(.dark)
        #if os(macOS)
        .frame(minWidth: 600, minHeight: 500)
        #endif
    }
    #if os(macOS)
    .defaultSize(width: 1180, height: 810)
    #endif
  }
}

#if os(macOS)
typealias NativeView = NSViewRepresentable
#else
typealias NativeView = UIViewRepresentable
#endif

struct StudioView: NativeView {
  func makeCoordinator() -> Controller { Controller() }
  #if os(macOS)
  func makeNSView(context: Context) -> WKWebView { context.coordinator.makeWebView() }
  func updateNSView(_ view: WKWebView, context: Context) {}
  static func dismantleNSView(_ view: WKWebView, coordinator: Controller) { coordinator.close(view) }
  #else
  func makeUIView(context: Context) -> WKWebView { context.coordinator.makeWebView() }
  func updateUIView(_ view: WKWebView, context: Context) {}
  static func dismantleUIView(_ view: WKWebView, coordinator: Controller) { coordinator.close(view) }
  #endif
}

final class Controller: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
  weak var view: WKWebView?
  private lazy var radio = Radio { [weak self] event in
    guard let data = try? JSONSerialization.data(withJSONObject: event),
      let json = String(data: data, encoding: .utf8) else { return }
    self?.view?.evaluateJavaScript("window.lumaEvent(\(json))")
  }
  private let home = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web")!

  func makeWebView() -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.userContentController.add(self, name: "lighting")
    #if os(macOS)
    configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "desktop")
    #else
    // transport.js uses the mobile user agent to hide the Mac-only serial adapter on iPad.
    configuration.defaultWebpagePreferences.preferredContentMode = .mobile
    #if targetEnvironment(simulator)
    if CommandLine.arguments.contains("--self-test") {
      configuration.websiteDataStore = .nonPersistent()
      try? FileManager.default.removeItem(at: selfTestReport)
    }
    #endif
    #endif
    let web = WKWebView(frame: .zero, configuration: configuration)
    web.navigationDelegate = self
    web.uiDelegate = self
    view = web
    web.loadFileURL(home, allowingReadAccessTo: home.deletingLastPathComponent())
    return web
  }
  func close(_ web: WKWebView) {
    view = nil
    radio.close()
    #if os(macOS)
    web.configuration.userContentController.removeScriptMessageHandler(forName: "desktop", contentWorld: .page)
    #endif
    web.configuration.userContentController.removeScriptMessageHandler(forName: "lighting")
  }
  private func trusted(_ message: WKScriptMessage) -> Bool {
    message.webView === view && message.frameInfo.isMainFrame &&
      message.frameInfo.request.url == home && view?.url == home
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    radio.close()
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard trusted(message), message.name == "lighting",
          let body = message.body as? [String: Any] else { return }
    radio.handle(body)
  }
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if action.targetFrame?.isMainFrame == true, action.request.url == home {
      radio.close()
      decisionHandler(.allow)
      return
    }
    if action.sourceFrame.isMainFrame, webView.url == home, action.navigationType == .linkActivated, let url = action.request.url,
       url.scheme == "mailto" || url.absoluteString == "https://github.com/VailElla/LumaSync/issues/new" {
      #if os(macOS)
      NSWorkspace.shared.open(url)
      #else
      UIApplication.shared.open(url)
      #endif
    }
    decisionHandler(.cancel)
  }
  #if os(macOS)
  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    guard frame.isMainFrame, frame.request.url == home, webView.url == home else {
      return completionHandler(nil)
    }
    let panel = NSOpenPanel()
    panel.canChooseDirectories = false
    panel.allowsMultipleSelection = false
    panel.allowedContentTypes = [.json]
    panel.begin { result in completionHandler(result == .OK ? panel.urls : nil) }
  }
  #endif

  #if targetEnvironment(simulator)
  private var selfTestReport: URL {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("self-test.json")
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard CommandLine.arguments.contains("--self-test") else { return }
    let script = """
      (() => {
        const click = id => document.querySelector('[data-action="'+id+'"]').click();
        const result = {groups: document.querySelectorAll('.group').length};
        click('shot'); click('tcm-A');
        result.tcm = document.querySelector('#read-A').textContent;
        click('devices'); click('query');
        result.telemetry = document.querySelector('#monitor').textContent.includes('RX · B9');
        click('lights');
        if (document.querySelector('[data-action=enable]')) click('enable');
        click('light'); click('color');
        const log = document.querySelector('#monitor').textContent;
        result.ack = log.includes('RX · B1 · ACK') && log.includes('RX · B2 · ACK');
        click('timeline'); click('save-step');
        result.steps = document.querySelectorAll('.timeline button').length;
        click('settings'); result.legal = document.querySelectorAll('details').length;
        result.ok = result.groups === 6 && result.tcm === '1/16' && result.telemetry && result.ack &&
          result.steps === 1 && result.legal > 0 && !!window.webkit.messageHandlers.lighting &&
          !window.webkit.messageHandlers.desktop;
        return JSON.stringify(result);
      })()
      """
    webView.callAsyncJavaScript("await globalThis.lumaReady; return " + script.trimmingCharacters(in: .whitespacesAndNewlines), arguments: [:], in: nil, in: .page) { response in
      let result: Any?, error: Error?
      switch response {
      case .success(let value): result = value; error = nil
      case .failure(let failure): result = nil; error = failure
      }
      let report = self.selfTestReport
      let failure = ["ok": false, "error": error?.localizedDescription ?? "No result"] as [String: Any]
      let data = (result as? String)?.data(using: .utf8) ?? (try? JSONSerialization.data(withJSONObject: failure))
      try? data?.write(to: report, options: .atomic)
    }
  }
  #endif
}

#if os(macOS)
// Serialize requests across windows so CLI state mutations keep their submission order.
private let desktopQueue = DispatchQueue(label: "LumaSync.desktop", qos: .userInitiated)

extension Controller: WKScriptMessageHandlerWithReply {
  func userContentController(_ userContentController: WKUserContentController,
                             didReceive message: WKScriptMessage,
                             replyHandler: @escaping (Any?, String?) -> Void) {
    guard message.name == "desktop", trusted(message),
          let request = message.body as? String, request.utf8.count <= 1_048_576 else {
      return replyHandler(nil, "Invalid desktop request")
    }
    desktopQueue.async {
      do {
        let response = try desktopResponse(Data(request.utf8))
        DispatchQueue.main.async { replyHandler(response, nil) }
      } catch {
        DispatchQueue.main.async { replyHandler(nil, "Invalid JSON or unavailable LumaSync helper") }
      }
    }
  }
}

private func desktopResponse(_ request: Data) throws -> String {
  _ = try JSONSerialization.jsonObject(with: request, options: .fragmentsAllowed)
  let process = Process()
  process.executableURL = helper
  process.arguments = ["--json", "ui"]
  let input = Pipe(), output = Pipe()
  process.standardInput = input
  process.standardOutput = output
  process.standardError = FileHandle.nullDevice
  let writer = input.fileHandleForWriting
  guard fcntl(writer.fileDescriptor, F_SETNOSIGPIPE, 1) == 0 else { throw CocoaError(.fileWriteUnknown) }
  try process.run()
  // Drain stdout concurrently even when the helper rejects a large request early.
  DispatchQueue.global(qos: .userInitiated).async {
    defer { try? writer.close() }
    try? writer.write(contentsOf: request)
  }
  let data = try output.fileHandleForReading.readToEnd() ?? Data()
  process.waitUntilExit()
  // The CLI also returns structured errors on nonzero exit. Preserve the exact JSON.
  _ = try JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)
  guard let response = String(data: data, encoding: .utf8) else { throw CocoaError(.fileReadCorruptFile) }
  return response
}
#endif
