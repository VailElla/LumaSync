// SPDX-License-Identifier: Apache-2.0
//! Only bundled, fixed resources are served. No filesystem routes, CORS,
//! arbitrary CLI arguments, credentials, telemetry or remote listeners.
use crate::{response, session};
use lumasync::Result;
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::LazyLock,
};
use tiny_http::{Header, Method, Request, Response, Server};

const ADDRESS: &str = "127.0.0.1:43167";
const ORIGIN: &str = "http://127.0.0.1:43167";
fn asset(path: &str) -> Option<(&'static str, &'static str)> {
    macro_rules! file {
        ($s:literal) => {
            include_str!(concat!("../../App/web/", $s))
        };
    }
    // Keep desktop startup within a single script request. Native WebViews load
    // the same files directly from disk in the order listed in the HTML.
    static DESKTOP: LazyLock<(String, String)> = LazyLock::new(|| {
        let mut html = String::new();
        let mut script = String::new();
        for line in file!("index.html").lines() {
            if let Some(name) = line
                .trim()
                .strip_prefix(r#"<script defer src=""#)
                .and_then(|s| s.strip_suffix(r#""></script>"#))
            {
                if script.is_empty() {
                    html.push_str(r#"    <script defer src="client.js"></script>"#);
                }
                let (_, source) = asset(&format!("/{name}")).expect("Bundled script missing");
                script.push_str(source);
                script.push('\n');
            } else {
                html.push_str(line);
                html.push('\n');
            }
        }
        (html, script)
    });
    let js = "application/javascript; charset=utf-8";
    Some(match path {
        "/" | "/index.html" => ("text/html; charset=utf-8", &DESKTOP.0),
        "/client.js" => (js, &DESKTOP.1),
        "/favicon.ico" => (
            "image/svg+xml",
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><rect width="108" height="108" rx="24" fill="#c1f582"/><path fill="#171d20" d="M44 27h17L46 81H29zM64 48h17l-9 33H55z"/></svg>"##,
        ),
        "/style.css" => ("text/css; charset=utf-8", file!("style.css")),
        "/engine.js" => (js, file!("engine.js")),
        "/core.js" => (js, file!("core.js")),
        "/wire.js" => (js, file!("wire.js")),
        "/transport.js" => (js, file!("transport.js")),
        "/legal.js" => (js, file!("legal.js")),
        "/session.js" => (js, file!("session.js")),
        "/ui.js" => (js, file!("ui.js")),
        _ => return None,
    })
}
fn header<'a>(req: &'a Request, k: &'static str) -> Option<&'a str> {
    req.headers()
        .iter()
        .find(|h| h.field.equiv(k))
        .map(|h| h.value.as_str())
}
fn serve_request(mut req: Request, path: &Path) {
    let mut status = 200;
    let (mime, body) = if header(&req, "Host") != Some(ADDRESS) {
        status = 403;
        ("text/plain", "Forbidden".to_string())
    } else if req.method() == &Method::Post && matches!(req.url(), "/session" | "/broadcast") {
        if header(&req, "Origin") != Some(ORIGIN)
            || header(&req, "X-LumaSync") != Some("1")
            || !matches!(req.body_length(), Some(1..=1_048_576))
        {
            status = 403;
            ("text/plain", "Forbidden".into())
        } else {
            let broadcast = req.url() == "/broadcast";
            let mut buf = vec![];
            let result = req
                .as_reader()
                .take(1_048_577)
                .read_to_end(&mut buf)
                .map_err(|e| e.to_string())
                .and_then(|_| serde_json::from_slice(&buf).map_err(|_| "Expected JSON".into()))
                .and_then(|v| {
                    if broadcast {
                        crate::publisher::request(v, Some(path))
                    } else {
                        session::transact(path, |s| s.ui(v))
                    }
                });
            ("application/json", response(result).to_string())
        }
    } else if let (Method::Get | Method::Head, Some((mime, asset))) =
        (req.method(), asset(req.url()))
    {
        (mime, asset.to_string())
    } else {
        status = 404;
        ("text/plain", "Not found".into())
    };
    let mut result = Response::from_data(body).with_status_code(status);
    for (name, value) in [
        ("Content-Type", mime),
        ("Cache-Control", "no-store"),
        ("X-Frame-Options", "DENY"),
        ("X-Content-Type-Options", "nosniff"),
        (
            "Content-Security-Policy",
            "frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
        ),
        ("Cross-Origin-Resource-Policy", "same-origin"),
    ] {
        result.add_header(Header::from_bytes(name, value).unwrap());
    }
    let _ = req.respond(result);
}
pub fn serve(path: PathBuf, open: bool, json_mode: bool) -> Result<Value> {
    let server = Server::http(ADDRESS).map_err(|e| format!("Unable to bind {ADDRESS}: {e}"))?;
    let url = format!("{ORIGIN}/");
    if open {
        #[cfg(windows)]
        let result = Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn();
        #[cfg(target_os = "macos")]
        let result = Command::new("open").arg(&url).spawn();
        #[cfg(not(any(windows, target_os = "macos")))]
        let result = Command::new("xdg-open").arg(&url).spawn();
        result.map_err(|e| e.to_string())?;
    }
    if json_mode {
        println!("{}", response(Ok(json!({"url":url,"stop":"Ctrl+C"}))))
    } else {
        println!("LumaSync  {url}   Ctrl+C to stop")
    }
    let _ = std::io::stdout().flush();
    // Keep the radio on one WinRT thread. Heartbeats and releases must
    // still reach the session while a queued relay write holds the adapter.
    let (radio, requests) = std::sync::mpsc::channel();
    let radio_path = path.clone();
    std::thread::spawn(move || {
        for request in requests {
            serve_request(request, &radio_path);
        }
    });
    for request in server.incoming_requests() {
        if request.method() == &Method::Post && request.url() == "/broadcast" {
            radio.send(request).map_err(|_| "Radio worker stopped")?;
        } else {
            serve_request(request, &path);
        }
    }
    Err("Server stopped".into())
}
