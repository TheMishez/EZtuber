//! Read-only Twitch chat over IRC (anonymous "justinfan" login: no account, no token,
//! nothing is ever sent to chat). Std-only, runs on its own thread, reconnects by itself.

use std::io::{self, BufRead, BufReader, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq)]
pub struct ChatMessage {
    pub user: String,
    pub text: String,
    pub badges: Vec<String>,
}

/// Bumped whenever settings change; a running reader exits when it no longer matches.
pub static GENERATION: AtomicU64 = AtomicU64::new(0);

pub fn valid_channel(c: &str) -> bool {
    (1..=25).contains(&c.len()) && c.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

/// Accepts "name", "#name" or a twitch.tv URL.
pub fn clean_channel(c: &str) -> String {
    let c = c.trim().trim_end_matches('/');
    let c = c.rsplit('/').next().unwrap_or(c);
    c.trim_start_matches('#').to_ascii_lowercase()
}

/// Parses a tagged PRIVMSG line. Returns None for anything else.
pub fn parse_line(line: &str) -> Option<ChatMessage> {
    let line = line.trim_end_matches(['\r', '\n']);
    let (tags, rest) = match line.strip_prefix('@') {
        Some(t) => t.split_once(' ')?,
        None => ("", line),
    };
    let idx = rest.find(" PRIVMSG #")?;
    let prefix = &rest[..idx];
    let (_, text) = rest[idx + " PRIVMSG #".len()..].split_once(" :")?;
    let mut user = prefix.trim_start_matches(':').split('!').next().unwrap_or("").to_string();
    let mut badges = Vec::new();
    for tag in tags.split(';') {
        if let Some(v) = tag.strip_prefix("badges=") {
            badges = v.split(',').filter_map(|b| b.split('/').next()).filter(|b| !b.is_empty()).map(String::from).collect();
        } else if let Some(v) = tag.strip_prefix("display-name=") {
            if !v.is_empty() {
                user = v.to_string();
            }
        }
    }
    Some(ChatMessage { user, text: text.to_string(), badges })
}

/// Can someone with these badges use chat commands under the `who` setting?
pub fn allowed(badges: &[String], who: &str) -> bool {
    let has = |b: &str| badges.iter().any(|x| x == b);
    let broadcaster = has("broadcaster");
    let mods = broadcaster || has("moderator");
    let vips = mods || has("vip");
    let subs = vips || has("subscriber") || has("founder");
    match who {
        "broadcaster" => broadcaster,
        "mods" => mods,
        "vips" => vips,
        "subs" => subs,
        _ => true,
    }
}

/// Starts a reader for `channel`, replacing any previous one. `status` gets
/// "connecting" / "connected" / "reconnecting" / "error"; `on_message` gets chat lines.
pub fn start(
    channel: String,
    status: impl Fn(&str, &str) + Send + 'static,
    on_message: impl Fn(ChatMessage) + Send + 'static,
) -> u64 {
    let my = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let _ = std::thread::Builder::new().name("ez-twitch".into()).spawn(move || {
        let alive = || GENERATION.load(Ordering::SeqCst) == my;
        let mut backoff = 1u64;
        while alive() {
            status("connecting", &channel);
            match session(&channel, &alive, &status, &on_message) {
                Ok(()) => break, // settings changed
                Err(e) => status("reconnecting", &e.to_string()),
            }
            for _ in 0..backoff {
                if !alive() {
                    return;
                }
                std::thread::sleep(Duration::from_secs(1));
            }
            backoff = (backoff * 2).min(30);
        }
    });
    my
}

/// Stops any running reader.
pub fn stop() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
}

fn session(
    channel: &str,
    alive: &dyn Fn() -> bool,
    status: &dyn Fn(&str, &str),
    on_message: &dyn Fn(ChatMessage),
) -> io::Result<()> {
    let addr = ("irc.chat.twitch.tv", 6667)
        .to_socket_addrs()?
        .next()
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "can't resolve Twitch"))?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(10))?;
    stream.set_read_timeout(Some(Duration::from_secs(1)))?;
    let nick = format!("justinfan{}", 10000 + (std::process::id() % 80000));
    write!(stream, "CAP REQ :twitch.tv/tags\r\nPASS SCHMOOPIIE\r\nNICK {nick}\r\nJOIN #{channel}\r\n")?;
    stream.flush()?;

    let mut reader = BufReader::new(stream.try_clone()?);
    let mut buf: Vec<u8> = Vec::new();
    let mut last_rx = Instant::now();
    loop {
        if !alive() {
            return Ok(());
        }
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) => return Err(io::Error::new(io::ErrorKind::ConnectionAborted, "Twitch closed the connection")),
            Ok(_) => {
                last_rx = Instant::now();
                let line = String::from_utf8_lossy(&buf).into_owned();
                buf.clear();
                if let Some(rest) = line.strip_prefix("PING") {
                    write!(stream, "PONG{}\r\n", rest.trim_end())?;
                    stream.flush()?;
                } else if line.contains(" 366 ") || line.contains(" ROOMSTATE ") {
                    status("connected", channel);
                } else if line.contains("NOTICE") && line.contains("Login") {
                    status("error", line.trim());
                } else if let Some(msg) = parse_line(&line) {
                    on_message(msg);
                }
            }
            // Read timeout: keep any partial line in `buf` and check if we should stop.
            Err(e) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {
                if last_rx.elapsed() > Duration::from_secs(400) {
                    return Err(io::Error::new(io::ErrorKind::TimedOut, "no data from Twitch"));
                }
            }
            Err(e) => return Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tagged_privmsg() {
        let line = "@badge-info=subscriber/5;badges=moderator/1,subscriber/3;display-name=CoolMod;id=x :coolmod!coolmod@coolmod.tmi.twitch.tv PRIVMSG #ezgg :!tilted lol\r\n";
        let m = parse_line(line).unwrap();
        assert_eq!(m.user, "CoolMod");
        assert_eq!(m.text, "!tilted lol");
        assert_eq!(m.badges, vec!["moderator", "subscriber"]);
        assert!(parse_line(":tmi.twitch.tv 001 justinfan123 :Welcome").is_none());
    }

    #[test]
    fn permission_levels() {
        let b = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(allowed(&b(&[]), "everyone"));
        assert!(!allowed(&b(&[]), "subs"));
        assert!(allowed(&b(&["founder"]), "subs"));
        assert!(allowed(&b(&["vip"]), "subs"));
        assert!(!allowed(&b(&["vip"]), "mods"));
        assert!(allowed(&b(&["broadcaster"]), "mods"));
        assert!(!allowed(&b(&["moderator"]), "broadcaster"));
    }

    #[test]
    fn channel_cleanup() {
        assert_eq!(clean_channel(" https://www.twitch.tv/Albright55/ "), "albright55");
        assert_eq!(clean_channel("#EZGG"), "ezgg");
        assert!(valid_channel("ezgg_co"));
        assert!(!valid_channel("bad name"));
    }
}
