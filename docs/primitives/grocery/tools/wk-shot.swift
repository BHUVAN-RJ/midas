import AppKit
import WebKit
// Renders an HTML file in WKWebView at a given size and writes a PNG.
let args = CommandLine.arguments
let url = URL(fileURLWithPath: args[1])
let out = args[2]
let width = CGFloat(Double(args[3]) ?? 1000)
let height = CGFloat(Double(args[4]) ?? 920)
let js = args.count > 5 ? args[5] : ""
let app = NSApplication.shared
class Loader: NSObject, WKNavigationDelegate {
  var web: WKWebView!
  func start() {
    web = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height))
    web.navigationDelegate = self
    web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
  }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    webView.evaluateJavaScript(js.isEmpty ? "1" : js) { result, error in
      print("result:", result ?? "nil")
      if let error = error { print("js error", error) }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
        webView.takeSnapshot(with: nil) { image, _ in
          let rep = NSBitmapImageRep(data: image!.tiffRepresentation!)!
          try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
          exit(0)
        }
      }
    }
  }
}
let loader = Loader()
loader.start()
app.run()
