//! Local HTTP + WebSocket server on 127.0.0.1 (std threads, no async runtime needed).
//!   GET /overlay/            -> avatar page (OBS browser source / overlay window)
//!   GET /avatar/<id>/<file>  -> avatar images
//!   GET /api/state           -> current snapshot JSON
//!   WS  /ws                  -> live events + commands (docs/WEBSOCKET_API.md)

use crate::shared::Shared;
use crate::ws::{self, Frame, Out};
use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::Duration;

const OVERLAY_HTML: &str = include_str!("../../src/overlay/index.html");
const OVERLAY_JS: &str = include_str!("../../src/overlay/overlay.js");
const OVERLAY_CSS: &str = include_str!("../../src/overlay/overlay.css");

/// Binds the preferred port, falling back to a free one. Returns the port in use.
pub fn start(shared: Arc<Shared>, preferred: u16) -> io::Result<u16> {
    let listener = TcpListener::bind(("127.0.0.1", preferred)).or_else(|_| TcpListener::bind(("127.0.0.1", 0)))?;
    let port = listener.local_addr()?.port();
    thread::Builder::new().name("ez-server".into()).spawn(move || {
        for stream in listener.incoming().flatten() {
            let shared = shared.clone();
            let _ = thread::Builder::new().name("ez-conn".into()).spawn(move || {
                let _ = handle(stream, shared);
            });
        }
    })?;
    Ok(port)
}

struct Request {
    path: String,
    query: String,
    headers: HashMap<String, String>,
}

fn read_request(reader: &mut BufReader<TcpStream>) -> io::Result<Option<Request>> {
    let mut line = String::new();
    if reader.read_line(&mut line)? == 0 {
        return Ok(None);
    }
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");
    if method != "GET" {
        return Ok(None);
    }
    let mut headers = HashMap::new();
    let mut total = line.len();
    loop {
        let mut h = String::new();
        let n = reader.read_line(&mut h)?;
        total += n;
        if n == 0 || total > 16 * 1024 {
            return Ok(None);
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    Ok(Some(Request { path: path.to_string(), query: query.to_string(), headers }))
}

fn respond(stream: &mut TcpStream, status: &str, ctype: &str, body: &[u8], extra: &str) -> io::Result<()> {
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nConnection: close\r\n{extra}\r\n",
        body.len()
    )?;
    stream.write_all(body)?;
    stream.flush()
}

fn mime(file: &str) -> &'static str {
    match file.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "apng" => "image/apng",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Only local pages and non-browser clients (no Origin) may connect, so websites
/// you visit can't poke your avatar through localhost.
pub fn origin_allowed(origin: Option<&String>) -> bool {
    let Some(o) = origin else { return true };
    if o == "null" || o.starts_with("tauri://") || o.starts_with("file://") {
        return true;
    }
    let host = o.split("://").nth(1).unwrap_or("");
    let host = host.split('/').next().unwrap_or("");
    let host = if host.starts_with('[') {
        host.split(']').next().map(|h| format!("{h}]")).unwrap_or_default()
    } else {
        host.split(':').next().unwrap_or("").to_string()
    };
    matches!(host.as_str(), "127.0.0.1" | "localhost" | "[::1]" | "tauri.localhost")
}

fn handle(stream: TcpStream, shared: Arc<Shared>) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut stream = stream;
    let Some(req) = read_request(&mut reader)? else { return Ok(()) };

    let is_upgrade = req.headers.get("upgrade").is_some_and(|u| u.eq_ignore_ascii_case("websocket"));
    if req.path == "/ws" && is_upgrade {
        if !origin_allowed(req.headers.get("origin")) {
            return respond(&mut stream, "403 Forbidden", "text/plain", b"forbidden origin", "");
        }
        let Some(key) = req.headers.get("sec-websocket-key") else {
            return respond(&mut stream, "400 Bad Request", "text/plain", b"missing key", "");
        };
        write!(
            stream,
            "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n\r\n",
            ws::accept_key(key)
        )?;
        stream.flush()?;
        return run_ws(stream, reader, shared);
    }

    let path = req.path.as_str();
    match path {
        "/" | "/overlay" => {
            let loc = if req.query.is_empty() { "/overlay/".to_string() } else { format!("/overlay/?{}", req.query) };
            respond(&mut stream, "302 Found", "text/plain", b"", &format!("Location: {loc}\r\n"))
        }
        "/overlay/" | "/overlay/index.html" => respond(&mut stream, "200 OK", "text/html; charset=utf-8", OVERLAY_HTML.as_bytes(), ""),
        "/overlay/overlay.js" => respond(&mut stream, "200 OK", "text/javascript; charset=utf-8", OVERLAY_JS.as_bytes(), ""),
        "/overlay/overlay.css" => respond(&mut stream, "200 OK", "text/css; charset=utf-8", OVERLAY_CSS.as_bytes(), ""),
        "/api/state" => {
            let body = shared.lock().engine.snapshot().to_string();
            respond(&mut stream, "200 OK", "application/json; charset=utf-8", body.as_bytes(), "Access-Control-Allow-Origin: *\r\n")
        }
        _ if path.starts_with("/premade/") => {
            // Gallery thumbnails, straight from the embedded premade files.
            let mut it = path["/premade/".len()..].splitn(2, '/');
            let slug = percent_decode(it.next().unwrap_or(""));
            let file = percent_decode(it.next().unwrap_or(""));
            match crate::store::premade_files(&slug).and_then(|fs| fs.iter().find(|(n, _)| *n == file)) {
                Some((_, bytes)) => respond(&mut stream, "200 OK", mime(&file), bytes, ""),
                None => respond(&mut stream, "404 Not Found", "text/plain", b"not found", ""),
            }
        }
        _ if path.starts_with("/avatar/") => {
            let mut it = path["/avatar/".len()..].splitn(2, '/');
            let id = percent_decode(it.next().unwrap_or(""));
            let file = percent_decode(it.next().unwrap_or(""));
            let file_path = shared.lock().store.file_path(&id, &file);
            match file_path.and_then(|p| std::fs::read(p).ok()) {
                Some(bytes) => respond(&mut stream, "200 OK", mime(&file), &bytes, ""),
                None => respond(&mut stream, "404 Not Found", "text/plain", b"not found", ""),
            }
        }
        _ => respond(&mut stream, "404 Not Found", "text/plain", b"not found", ""),
    }
}

fn run_ws(stream: TcpStream, mut reader: BufReader<TcpStream>, shared: Arc<Shared>) -> io::Result<()> {
    stream.set_read_timeout(None)?;
    let (tx, rx) = mpsc::channel::<Out>();
    let mut writer = stream.try_clone()?;
    let writer_thread = thread::spawn(move || {
        for out in rx {
            let close = matches!(out, Out::Close);
            if ws::write_out(&mut writer, &out).is_err() || close {
                break;
            }
        }
        let _ = writer.shutdown(std::net::Shutdown::Both);
    });

    // Send the snapshot before registering, so it always arrives first.
    let snapshot = shared.lock().engine.snapshot();
    let _ = tx.send(Out::Text(snapshot.to_string()));
    let id = shared.hub.add_client(tx.clone());

    loop {
        match ws::read_message(&mut reader) {
            Ok(Frame::Text(text)) => {
                let reply = match serde_json::from_str::<serde_json::Value>(&text) {
                    Ok(cmd) => shared.with_engine(|e| e.handle_command(&cmd)),
                    Err(_) => serde_json::json!({ "event": "error", "error": "invalid JSON" }),
                };
                let _ = tx.send(Out::Text(reply.to_string()));
            }
            Ok(Frame::Ping(p)) => {
                let _ = tx.send(Out::Pong(p));
            }
            Ok(Frame::Other) => {}
            Ok(Frame::Close) | Err(_) => break,
        }
    }
    shared.hub.remove_client(id);
    let _ = tx.send(Out::Close);
    drop(tx);
    let _ = writer_thread.join();
    Ok(())
}
