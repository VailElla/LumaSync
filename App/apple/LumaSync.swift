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
  @AppStorage("appearance") private var appearance = "auto"
  #if os(iOS)
  private var scheme: ColorScheme? {
    switch appearance {
    case "light": return .light
    case "dark": return .dark
    default: return nil
    }
  }

  @UIApplicationDelegateAdaptor(BluetoothAppDelegate.self) var appDelegate
  #endif
  var body: some Scene {
    WindowGroup {
      StudioView(appearance: appearance)
        #if os(iOS)
        .preferredColorScheme(scheme)
        // The page owns all four safe areas, including the landscape sensor housing.
        .ignoresSafeArea(.container)
        #endif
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
  let appearance: String
  func makeCoordinator() -> Controller { Controller() }
  #if os(macOS)
  func makeNSView(context: Context) -> WKWebView { context.coordinator.makeWebView() }
  func updateNSView(_ view: WKWebView, context: Context) {
    context.coordinator.updateAppearance(appearance)
  }
  static func dismantleNSView(_ view: WKWebView, coordinator: Controller) { coordinator.close(view) }
  #else
  func makeUIView(context: Context) -> WKWebView { context.coordinator.makeWebView() }
  func updateUIView(_ view: WKWebView, context: Context) {
    context.coordinator.updateAppearance(appearance)
  }
  static func dismantleUIView(_ view: WKWebView, coordinator: Controller) { coordinator.close(view) }
  #endif
}

final class Controller: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
  weak var view: WKWebView?
  private var appearance = "auto"
  private static func mode(_ value: String?) -> String {
    guard let value, value == "dark" || value == "light" else { return "auto" }
    return value
  }
  #if os(macOS)
  // Clearing the SwiftUI preference can leave an existing window pinned.
  // Nil on the window restores live inheritance from the application.
  private func updateWindowAppearance() {
    switch appearance {
    case "dark": view?.window?.appearance = NSAppearance(named: .darkAqua)
    case "light": view?.window?.appearance = NSAppearance(named: .aqua)
    default: view?.window?.appearance = nil
    }
  }
  #endif
  func updateAppearance(_ value: String) {
    let mode = Self.mode(value)
    guard mode != appearance else { return }
    appearance = mode
    #if os(macOS)
    updateWindowAppearance()
    #endif
    view?.evaluateJavaScript("window.applyAppearance?.('\(mode)')")
  }
  #if os(macOS)
  private lazy var radio = Radio { [weak self] event in self?.emit(event) }
  private lazy var panel = Radio { [weak self] event in
    var message = event
    message["channel"] = "panel"
    self?.emit(message)
  }
  #endif
  func emit(_ event: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: event),
      let json = String(data: data, encoding: .utf8) else { return }
    view?.evaluateJavaScript("window.lumaEvent(\(json))")
  }
  private let home = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web")!

  func makeWebView() -> WKWebView {
    #if os(macOS)
    radio.counterpart = panel
    panel.counterpart = radio
    #endif
    let configuration = WKWebViewConfiguration()
    appearance = Self.mode(UserDefaults.standard.string(forKey: "appearance"))
    configuration.userContentController.add(self, name: "appearance")
    configuration.userContentController.addUserScript(WKUserScript(
      source: "window.lumaAppearance = '\(appearance)'", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    configuration.userContentController.add(self, name: "lighting")
    configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "broadcast")
    #if os(macOS)
    configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "desktop")
    #else
    // Use the same responsive viewport on iPhone and iPad.
    configuration.defaultWebpagePreferences.preferredContentMode = .mobile
    configuration.userContentController.addUserScript(WKUserScript(
      source: "globalThis.lumaNativeFollow = true", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    #if os(iOS)
    if CommandLine.arguments.contains("--self-test") {
      configuration.websiteDataStore = .nonPersistent()
      try? FileManager.default.removeItem(at: selfTestReport)
    }
    #endif
    #endif
    let web = WKWebView(frame: .zero, configuration: configuration)
    #if os(iOS)
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.scrollView.bounces = false
    web.isOpaque = false
    web.backgroundColor = UIColor { traits in
      traits.userInterfaceStyle == .dark
        ? UIColor(red: 13/255, green: 19/255, blue: 32/255, alpha: 1)
        : UIColor(red: 244/255, green: 247/255, blue: 251/255, alpha: 1)
    }
    #endif
    web.navigationDelegate = self
    web.uiDelegate = self
    view = web
    web.loadFileURL(home, allowingReadAccessTo: home.deletingLastPathComponent())
    return web
  }
  func close(_ web: WKWebView) {
    LampPublisher.shared.detach(web)
    web.configuration.userContentController.removeScriptMessageHandler(forName: "broadcast", contentWorld: .page)
    view = nil
    #if os(macOS)
    radio.close()
    panel.close()
    web.configuration.userContentController.removeScriptMessageHandler(forName: "desktop", contentWorld: .page)
    #endif
    web.configuration.userContentController.removeScriptMessageHandler(forName: "appearance")
    web.configuration.userContentController.removeScriptMessageHandler(forName: "lighting")
  }
  private func trusted(_ message: WKScriptMessage) -> Bool {
    message.webView === view && message.frameInfo.isMainFrame &&
      message.frameInfo.request.url == home && view?.url == home
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    LampPublisher.shared.detach(webView)
    #if os(macOS)
    radio.close()
    panel.close()
    #else
    webView.reload()
    #endif
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard trusted(message) else { return }
    if message.name == "appearance" {
      UserDefaults.standard.set(Self.mode(message.body as? String), forKey: "appearance")
      return
    }
    guard message.name == "lighting",
          let body = message.body as? [String: Any] else { return }
    #if os(iOS)
    MobileSession.shared.handle(body, from: self)
    #else
    let input = body["channel"] as? String == "panel"
    (input ? panel : radio).handle(body)
    #endif
  }
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if action.targetFrame?.isMainFrame == true, action.request.url == home {
      LampPublisher.shared.detach(webView)
      #if os(macOS)
      radio.close()
      panel.close()
      #endif
      decisionHandler(.allow)
      return
    }
    if action.sourceFrame.isMainFrame, webView.url == home, action.navigationType == .linkActivated, let url = action.request.url,
       url.scheme == "mailto" ||
       url.absoluteString == "https://github.com/VailElla/LumaSync" ||
       url.absoluteString == "https://github.com/VailElla/LumaSync/issues/new" {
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
    panel.appearance = webView.window?.appearance
    panel.canChooseDirectories = false
    panel.allowsMultipleSelection = false
    panel.allowedContentTypes = [.json]
    panel.begin { result in completionHandler(result == .OK ? panel.urls : nil) }
  }
  #endif

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    #if os(macOS)
    updateWindowAppearance()
    #endif
    webView.evaluateJavaScript("window.applyAppearance?.('\(appearance)')")
    #if os(iOS)
    runSelfTest(webView)
    #endif
  }

  #if os(iOS)
  private var selfTestReport: URL {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("self-test.json")
  }

  private func runSelfTest(_ webView: WKWebView) {
    guard CommandLine.arguments.contains("--self-test") else { return }
    var finalPage = "devices"
    let landscape = CommandLine.arguments.contains("--landscape")
    #if targetEnvironment(simulator)
    finalPage = ["lights","timeline","scenes","settings","setup","handheld"].first {
      CommandLine.arguments.contains("--show-" + $0)
    } ?? "devices"
    if let scene = webView.window?.windowScene {
      scene.requestGeometryUpdate(.iOS(interfaceOrientations: landscape ? .landscapeLeft : .portrait)) {
        print("Simulator orientation request: \($0.localizedDescription)")
      }
    }
    #endif
    let script = """
      (async () => {
        const click = id => document.querySelector('[data-action="'+id+'"]').click();
        const main = document.querySelector("main");
        const nav = document.querySelector("nav");
        const audit = {};
        const layout = () => {
          const box = el => {
            const {left, top, right, bottom} = el.getBoundingClientRect();
            return [left, top, right, bottom];
          };
          const aside = document.querySelector("aside");
          return {
            viewport: [innerWidth, innerHeight],
            client: [document.documentElement.clientWidth, document.documentElement.clientHeight],
            visual: [visualViewport.width, visualViewport.height, visualViewport.scale],
            landscape: matchMedia("(max-height: 540px) and (min-width: 540px) and (orientation: landscape)").matches,
            display: getComputedStyle(document.body).display,
            body: box(document.body), aside: box(aside), nav: box(nav), main: box(main),
            padding: getComputedStyle(aside).padding,
            buttons: Array.from(nav.children, box)
          };
        };
        const geometry = {};
        // Rotation can update the CSS viewport before WebKit resizes the
        // visible viewport and fixed body. Never wait on the navigation itself.
        if (\(landscape)) {
          geometry.beforeRotationCheck = layout();
          const deadline = performance.now() + 10000;
          let previous = "", stable = 0;
          while (stable < 3 && performance.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
            const {clientWidth: w, clientHeight: h} = document.documentElement;
            const body = document.body.getBoundingClientRect();
            const ready = w > h && w === innerWidth && h === innerHeight &&
              Math.abs(visualViewport.width - w) <= 1 && Math.abs(visualViewport.height - h) <= 1 &&
              Math.abs(body.width - w) <= 1 && Math.abs(body.height - h) <= 1;
            const size = w + "x" + h;
            stable = ready ? (previous === size ? stable + 1 : 1) : 0;
            previous = size;
          }
          if (stable < 3) audit.rotation = ["Landscape viewport did not settle"];
        }
        const check = (name) => {
          const rect = main.getBoundingClientRect();
          const tabs = nav.getBoundingClientRect();
          const visible = [...document.querySelectorAll("button,input,select,summary")]
            .filter(el => {
              // WebKit can retain layout boxes for descendants of a collapsed disclosure.
              const hidden = el.closest("details:not([open])");
              if (hidden && !(el.tagName === "SUMMARY" && el.parentElement === hidden)) return false;
              return el.getClientRects().length && el.offsetWidth;
            });
          const failures = [];
          if (main.scrollWidth > main.clientWidth + 1) failures.push("page width");
          if (tabs.bottom > innerHeight+1 || tabs.right > innerWidth+1 ||
            (tabs.top < rect.bottom-1 && tabs.right > rect.left+1)) failures.push("navigation overlap");
          if (name === "home" || failures.includes("navigation overlap") && !geometry.failure)
            geometry[failures.length ? "failure" : name] = layout();
          for (const element of visible) {
            const box = element.getBoundingClientRect();
            const target = element.type === "checkbox" ? element.closest("label") : element;
            if (box.left < -1 || box.right > innerWidth+1 ||
                target.getBoundingClientRect().height < 43.9 ||
                element.tagName === "BUTTON" && element.scrollWidth > element.clientWidth+1) {
              failures.push((element.id || element.dataset.action || element.tagName) +
                " " + Math.round(box.width) + "x" + Math.round(box.height));
            }
          }
          main.scrollTop = main.scrollHeight;
          const last = visible.filter(el => main.contains(el)).at(-1);
          if (last && last.getBoundingClientRect().bottom > rect.bottom+1) {
            failures.push("inaccessible " + (last.id || last.dataset.action || last.tagName) +
              " at " + last.getBoundingClientRect().bottom + " of " + rect.bottom);
          }
          main.scrollTop = 0;
          audit[name] = failures;
        };
        check("home");
        const result = {
          size: [innerWidth,innerHeight], audit, geometry,
          discovery: !!document.querySelector('[data-action=discover]'),
          disconnected: !document.querySelector('[data-action=light]'),
          nativeRadio: !!window.webkit.messageHandlers.lighting && !window.webkit.messageHandlers.desktop
        };
        const {relay} = await window.webkit.messageHandlers.broadcast.postMessage({op:"status"});
        const words = Luma.rust("mobileAdvertisement", {data: Luma.rust("advertisement", {
          output:{id:[18,52,86],group:1}, seq:7, intent:{command:"dim",value:5}
        })});
        result.broadcast = !relay && !!document.querySelector('[data-action="direct-computer"]') &&
          !!document.querySelector('[data-action="direct"]') &&
          words.join() === [78,0x807f,0x2000,0x0507,0x1412,0x2157,0x2041,0x2002,0x2001].join();
        click('setup'); check("controller");
        document.getElementById("manual").open = true; check("custom");
        click('back'); click('handheld'); check("panel");
        result.panel = !!document.querySelector('[data-action=panel-scan]');
        click('back'); click('lights'); check('disconnected'); click('enable'); check('adjust');
        const dim = document.getElementById('l-dim');
        dim.value = '37';
        dim.dispatchEvent(new Event('input', {bubbles:true}));
        result.noOutput = !document.querySelector('[data-action=light]');
        click('timeline'); click('save-step'); check('sequence');
        result.steps = document.querySelectorAll('.timeline button').length;
        click('scenes'); check('scenes');
        const scene = document.getElementById('scene');
        scene.value = 'On-device check';
        click('save');
        result.confirm = document.getElementById('dialog').open;
        document.getElementById('confirm').click();
        click('load-0');
        result.draft = document.getElementById('l-dim').value;
        click('settings'); check('settings'); result.legal = document.querySelectorAll('details').length;
        click('devices');
        if ('\(finalPage)' !== 'devices') click('\(finalPage)');
        document.getElementById("toast").hidden=true;
        result.ok = Object.values(audit).every(errors => !errors.length) && result.discovery && result.disconnected && result.nativeRadio && result.broadcast && result.panel &&
          result.noOutput && result.steps === 1 && result.confirm && result.draft === '37' && result.legal > 0;
        return JSON.stringify(result);
      })()
      """
    webView.callAsyncJavaScript("await globalThis.lumaReady; await new Promise(resolve => setTimeout(resolve,900)); return " + script.trimmingCharacters(in: .whitespacesAndNewlines), arguments: [:], in: nil, in: .page) { response in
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
#endif

extension Controller: WKScriptMessageHandlerWithReply {
  func userContentController(_ userContentController: WKUserContentController,
                             didReceive message: WKScriptMessage,
                             replyHandler: @escaping (Any?, String?) -> Void) {
    guard trusted(message), let view else { return replyHandler(nil, "Invalid origin") }
    if message.name == "broadcast", let body = message.body as? [String: Any] {
      #if os(iOS)
      if body["op"] as? String == "reserve", let seed = body["seq"] as? Int, (0...255).contains(seed) {
        return replyHandler(["seq": MobileSession.shared.reserveLocal(seed)], nil)
      }
      #endif
      return LampPublisher.shared.handle(body, from: view, reply: replyHandler)
    }
    #if os(macOS)
    guard message.name == "desktop",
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
    #else
    replyHandler(nil, "Invalid broadcast request")
    #endif
  }
}

#if os(macOS)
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
