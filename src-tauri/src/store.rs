//! Avatars on disk: <root>/<avatarId>/avatar.json + image files.
//! Format documented in docs/AVATAR_FORMAT.md.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const FORMAT: &str = "eztuber-avatar";
pub const IMAGE_EXT: &[&str] = &["png", "apng", "gif", "webp", "jpg", "jpeg", "svg"];
pub const ANIMATIONS: &[&str] = &["bounce", "shake", "wobble", "pulse", "squash", "none"];

// Premade avatars from assets/premades, embedded at build time (see build.rs).
include!(concat!(env!("OUT_DIR"), "/premades.rs"));

pub fn premade_files(slug: &str) -> Option<&'static [(&'static str, &'static [u8])]> {
    PREMADES.iter().find(|(s, _)| *s == slug).map(|(_, f)| *f)
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Images {
    pub idle: Option<String>,
    pub talk: Option<String>,
    pub idle_blink: Option<String>,
    pub talk_blink: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Effects {
    /// Gentle idle sway so a still image looks alive.
    pub float: bool,
    /// Darken the avatar while you're quiet.
    pub dim_quiet: bool,
    /// Mirror the avatar horizontally.
    pub flip: bool,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct AvatarState {
    pub id: String,
    pub name: String,
    pub animation: String,
    pub hotkey: String,
    /// MIDI trigger, e.g. "note:60" or "cc:21".
    pub midi: String,
    /// Gamepad button name, e.g. "South" or "DPadUp".
    pub gamepad: String,
    /// Mouse button: "Middle", "Mouse4" or "Mouse5".
    pub mouse: String,
    /// Twitch chat command that switches to this state, e.g. "!tilted".
    pub chat_command: String,
    /// Go back to the previous state after this many seconds (0 = stay).
    pub return_after: u32,
    pub effects: Effects,
    pub images: Images,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Avatar {
    pub format: String,
    pub version: u32,
    pub id: String,
    pub name: String,
    pub rev: u64,
    pub default_state: Option<String>,
    /// State to switch to after `afk_seconds` of silence (None = off).
    pub afk_state: Option<String>,
    pub afk_seconds: u32,
    pub states: Vec<AvatarState>,
}

#[derive(Serialize, Clone, Debug)]
pub struct AvatarInfo {
    pub id: String,
    pub name: String,
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// A bare file name that stays inside the avatar folder.
pub fn valid_file_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\', ':', '\0'])
}

pub fn new_id(prefix: &str) -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    use std::time::{SystemTime, UNIX_EPOCH};
    let mut h = RandomState::new().build_hasher();
    h.write_u128(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    format!("{}_{:08x}", prefix, h.finish() as u32)
}

pub fn blank_state(name: &str) -> AvatarState {
    AvatarState { id: new_id("s"), name: name.into(), animation: "bounce".into(), ..Default::default() }
}

fn clean_file(f: Option<String>) -> Option<String> {
    f.filter(|s| valid_file_name(s))
}

/// Fixes up anything hand-edited or sent from the UI so the rest of the app can trust it.
pub fn normalize(mut a: Avatar, id: &str) -> Avatar {
    a.format = FORMAT.into();
    a.version = 1;
    a.id = id.into();
    a.name = a.name.chars().take(80).collect();
    if a.name.trim().is_empty() {
        a.name = "Avatar".into();
    }
    let mut seen = std::collections::HashSet::new();
    for s in a.states.iter_mut() {
        if !valid_id(&s.id) || !seen.insert(s.id.clone()) {
            s.id = new_id("s");
            seen.insert(s.id.clone());
        }
        s.name = s.name.chars().take(60).collect();
        if s.name.trim().is_empty() {
            s.name = "State".into();
        }
        s.hotkey = s.hotkey.chars().take(64).collect();
        s.midi = s.midi.chars().take(16).collect();
        s.gamepad = s.gamepad.chars().take(32).collect();
        if !["", "Middle", "Mouse4", "Mouse5"].contains(&s.mouse.as_str()) {
            s.mouse.clear();
        }
        s.chat_command = normalize_command(&s.chat_command);
        s.return_after = s.return_after.min(3600);
        if !ANIMATIONS.contains(&s.animation.as_str()) {
            s.animation = "bounce".into();
        }
        let im = std::mem::take(&mut s.images);
        s.images = Images {
            idle: clean_file(im.idle),
            talk: clean_file(im.talk),
            idle_blink: clean_file(im.idle_blink),
            talk_blink: clean_file(im.talk_blink),
        };
    }
    if a.states.is_empty() {
        a.states.push(blank_state("Default"));
    }
    if !a.states.iter().any(|s| Some(&s.id) == a.default_state.as_ref()) {
        a.default_state = Some(a.states[0].id.clone());
    }
    if !a.states.iter().any(|s| Some(&s.id) == a.afk_state.as_ref()) {
        a.afk_state = None;
    }
    a.afk_seconds = if a.afk_seconds == 0 { 60 } else { a.afk_seconds.clamp(5, 3600) };
    a
}

/// "Tilted " -> "!tilted". Empty stays empty.
pub fn normalize_command(c: &str) -> String {
    let c: String = c.chars().filter(|ch| !ch.is_whitespace()).take(32).collect::<String>().to_lowercase();
    if c.is_empty() || c == "!" {
        String::new()
    } else if c.starts_with('!') {
        c
    } else {
        format!("!{c}")
    }
}

pub struct Store {
    root: PathBuf,
}

impl Store {
    pub fn new(root: PathBuf) -> std::io::Result<Self> {
        fs::create_dir_all(&root)?;
        Ok(Self { root })
    }

    pub fn dir(&self, id: &str) -> Option<PathBuf> {
        valid_id(id).then(|| self.root.join(id))
    }

    pub fn list(&self) -> Vec<AvatarInfo> {
        let mut out: Vec<AvatarInfo> = fs::read_dir(&self.root)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let id = e.file_name().to_string_lossy().into_owned();
                self.load(&id).ok().map(|a| AvatarInfo { id: a.id, name: a.name })
            })
            .collect();
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        out
    }

    pub fn load(&self, id: &str) -> Result<Avatar, String> {
        let dir = self.dir(id).ok_or("bad avatar id")?;
        let text = fs::read_to_string(dir.join("avatar.json")).map_err(|e| e.to_string())?;
        let a: Avatar = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        Ok(normalize(a, id))
    }

    pub fn save(&self, a: Avatar) -> Result<Avatar, String> {
        let id = a.id.clone();
        let dir = self.dir(&id).ok_or("bad avatar id")?;
        let mut clean = normalize(a, &id);
        clean.rev += 1;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let tmp = dir.join("avatar.json.tmp");
        let text = serde_json::to_string_pretty(&clean).map_err(|e| e.to_string())?;
        fs::write(&tmp, text).map_err(|e| e.to_string())?;
        fs::rename(&tmp, dir.join("avatar.json")).map_err(|e| e.to_string())?;
        Ok(clean)
    }

    /// New avatar: blank, or a copy of a bundled premade (e.g. "ez-blob", "croak").
    pub fn create(&self, name: &str, premade: Option<&str>) -> Result<Avatar, String> {
        let id = new_id("a");
        let dir = self.dir(&id).ok_or("bad avatar id")?;
        let mut a = Avatar { states: vec![blank_state("Default")], ..Default::default() };
        if let Some(slug) = premade {
            let files = premade_files(slug).ok_or_else(|| format!("unknown premade {slug}"))?;
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            for (file, bytes) in files {
                fs::write(dir.join(file), bytes).map_err(|e| e.to_string())?;
            }
            let json = files.iter().find(|(f, _)| *f == "avatar.json").ok_or("premade has no avatar.json")?.1;
            a = serde_json::from_slice(json).map_err(|e| e.to_string())?;
        }
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        if !name.trim().is_empty() {
            a.name = name.trim().into();
        }
        a.id = id;
        a.rev = 0;
        self.save(a)
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let dir = self.dir(id).ok_or("bad avatar id")?;
        fs::remove_dir_all(dir).map_err(|e| e.to_string())
    }

    /// Copies an image into the avatar folder and returns its new file name.
    pub fn import_image(&self, id: &str, src: &Path) -> Result<String, String> {
        let dir = self.dir(id).ok_or("bad avatar id")?;
        let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        if !IMAGE_EXT.contains(&ext.as_str()) {
            return Err(format!("unsupported image type .{ext}"));
        }
        let stem: String = src
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
            .take(40)
            .collect();
        let stem = if stem.is_empty() { "image".to_string() } else { stem };
        let name = format!("{stem}-{}.{ext}", &new_id("x")[2..8]);
        fs::copy(src, dir.join(&name)).map_err(|e| e.to_string())?;
        Ok(name)
    }

    /// New avatar from in-memory files (used by importers). Files must be images.
    pub fn create_with_files(&self, mut a: Avatar, files: &[(String, Vec<u8>)]) -> Result<Avatar, String> {
        let id = new_id("a");
        let dir = self.dir(&id).ok_or("bad avatar id")?;
        for (name, _) in files {
            let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
            if !valid_file_name(name) || !IMAGE_EXT.contains(&ext.as_str()) {
                return Err(format!("bad file name {name}"));
            }
        }
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        for (name, bytes) in files {
            fs::write(dir.join(name), bytes).map_err(|e| e.to_string())?;
        }
        a.id = id;
        a.rev = 0;
        self.save(a)
    }

    /// Path to an image inside an avatar folder, refusing anything that escapes it.
    pub fn file_path(&self, id: &str, file: &str) -> Option<PathBuf> {
        if !valid_file_name(file) {
            return None;
        }
        self.dir(id).map(|d| d.join(file))
    }
}

/// Standard base64 decoder (importers send images as base64 over IPC).
pub fn base64_decode(s: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut buf, mut bits) = (0u32, 0u32);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b'\r' | b'\n' | b' ' => continue,
            _ => return Err("invalid base64".into()),
        } as u32;
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn premades_are_embedded_and_valid() {
        let index: Vec<serde_json::Value> = serde_json::from_str(PREMADE_INDEX).unwrap();
        assert!(index.len() >= 6);
        for item in index {
            let slug = item["slug"].as_str().unwrap();
            let files = premade_files(slug).expect("premade embedded");
            let json = files.iter().find(|(f, _)| *f == "avatar.json").unwrap().1;
            let a: Avatar = serde_json::from_slice(json).unwrap();
            for s in &a.states {
                for img in [&s.images.idle, &s.images.talk, &s.images.idle_blink, &s.images.talk_blink] {
                    let f = img.as_deref().unwrap();
                    assert!(files.iter().any(|(n, _)| *n == f), "{slug}: missing {f}");
                }
            }
        }
    }

    #[test]
    fn base64_roundtrip() {
        assert_eq!(base64_decode("aGVsbG8gd29ybGQ=").unwrap(), b"hello world");
        assert_eq!(base64_decode("TWFu").unwrap(), b"Man");
        assert!(base64_decode("@@").is_err());
    }
}
