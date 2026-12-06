use serde::{Deserialize, Serialize};
use std::path::Path;

pub const DEFAULT_PORT: u16 = 7856;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Local server port for the OBS browser source and WebSocket API.
    pub port: u16,
    pub mic_device_id: String,
    /// 0–100 on the meter scale (-60 dBFS .. 0 dBFS).
    pub threshold: f64,
    /// How long to keep "talking" after the level drops below the threshold.
    pub hold_ms: u64,
    /// Browser/WebView2 noise suppression on the mic.
    pub noise_suppression: bool,
    /// High-pass filter (~120 Hz) to ignore desk thumps, fans and keyboard rumble.
    pub low_cut: bool,
    pub active_avatar_id: Option<String>,
    pub mute_hotkey: String,
    pub ptt_hotkey: String,
    /// When set, the mic is ignored and only push-to-talk opens the mouth.
    pub ptt_only: bool,
    /// "transparent" or any hex colour like "#00ff00" for the avatar window.
    pub overlay_bg: String,
    /// Closing the window hides EZ Tuber to the tray instead of quitting.
    pub close_to_tray: bool,
    /// Launch with Windows (managed through the autostart plugin).
    pub autostart: bool,
    /// Start hidden in the tray.
    pub start_minimized: bool,
    /// Twitch chat commands.
    pub twitch_enabled: bool,
    pub twitch_channel: String,
    /// Who may use chat commands: "everyone", "subs", "vips", "mods" or "broadcaster".
    pub twitch_who: String,
    /// Seconds between chat-triggered switches.
    pub twitch_cooldown: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            port: DEFAULT_PORT,
            mic_device_id: String::new(),
            threshold: 30.0,
            hold_ms: 250,
            noise_suppression: false,
            low_cut: false,
            active_avatar_id: None,
            mute_hotkey: "CommandOrControl+Alt+M".into(),
            ptt_hotkey: String::new(),
            ptt_only: false,
            overlay_bg: "transparent".into(),
            close_to_tray: true,
            autostart: false,
            start_minimized: false,
            twitch_enabled: false,
            twitch_channel: String::new(),
            twitch_who: "everyone".into(),
            twitch_cooldown: 10,
        }
    }
}

impl Settings {
    pub fn load(path: &Path) -> Self {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let text = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(path, text).map_err(|e| e.to_string())
    }
}
