//! Live avatar state (expression, talking, muted) and the command protocol
//! shared by WebSocket clients, hotkeys and the control panel.
//! Every mutating call returns the events to broadcast.

use crate::store::Avatar;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Engine {
    pub avatar: Option<Avatar>,
    pub state_id: Option<String>,
    pub mic_talking: bool,
    /// Some(true/false) forces talking (push-to-talk); None follows the mic.
    pub talk_override: Option<bool>,
    pub muted: bool,
    /// (when, state) to go back to after a timed state ("return after N seconds").
    pub return_to: Option<(Instant, String)>,
    /// The state we were in before going AFK; talking again switches back to it.
    pub afk_from: Option<String>,
    /// Last time talking started or stopped (for the AFK timer).
    pub last_voice: Option<Instant>,
}

fn pct(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

impl Engine {
    pub fn talking(&self) -> bool {
        self.talk_override.unwrap_or(!self.muted && self.mic_talking)
    }

    pub fn public_avatar(&self) -> Value {
        let Some(a) = &self.avatar else { return Value::Null };
        let url = |f: &Option<String>| match f {
            Some(f) => json!(format!("/avatar/{}/{}?v={}", pct(&a.id), pct(f), a.rev)),
            None => Value::Null,
        };
        json!({
            "id": a.id,
            "name": a.name,
            "states": a.states.iter().map(|s| json!({
                "id": s.id,
                "name": s.name,
                "animation": s.animation,
                "effects": { "float": s.effects.float, "dimQuiet": s.effects.dim_quiet, "flip": s.effects.flip },
                "images": {
                    "idle": url(&s.images.idle),
                    "talk": url(&s.images.talk),
                    "idleBlink": url(&s.images.idle_blink),
                    "talkBlink": url(&s.images.talk_blink),
                }
            })).collect::<Vec<_>>(),
        })
    }

    pub fn snapshot(&self) -> Value {
        json!({
            "event": "snapshot",
            "avatar": self.public_avatar(),
            "stateId": self.state_id,
            "talking": self.talking(),
            "muted": self.muted,
        })
    }

    pub fn set_avatar(&mut self, a: Avatar) -> Vec<Value> {
        let keep = self.state_id.as_ref().is_some_and(|id| a.states.iter().any(|s| &s.id == id));
        if !keep {
            self.state_id = a.default_state.clone().or_else(|| a.states.first().map(|s| s.id.clone()));
        }
        self.avatar = Some(a);
        vec![self.snapshot()]
    }

    fn find_state(&self, r: &str) -> Option<String> {
        let a = self.avatar.as_ref()?;
        let low = r.to_lowercase();
        a.states
            .iter()
            .find(|s| s.id == r)
            .or_else(|| a.states.iter().find(|s| s.name.to_lowercase() == low))
            .map(|s| s.id.clone())
    }

    /// Switches state because someone asked (hotkey, click, chat, API). Starts the
    /// state's "return after" timer and cancels AFK.
    pub fn set_state(&mut self, r: &str) -> Option<Vec<Value>> {
        let id = self.find_state(r)?;
        let prev = self.state_id.clone();
        let secs = self
            .avatar
            .as_ref()
            .and_then(|a| a.states.iter().find(|s| s.id == id))
            .map(|s| s.return_after)
            .unwrap_or(0);
        self.afk_from = None;
        self.return_to = match prev {
            Some(p) if secs > 0 && p != id => Some((Instant::now() + Duration::from_secs(secs as u64), p)),
            _ => None,
        };
        Some(self.switch_to(&id))
    }

    fn switch_to(&mut self, id: &str) -> Vec<Value> {
        if self.state_id.as_deref() == Some(id) {
            return vec![];
        }
        self.state_id = Some(id.to_string());
        vec![json!({ "event": "state", "stateId": id })]
    }

    /// The state whose Twitch chat command matches, e.g. "!tilted".
    pub fn state_for_chat(&self, command: &str) -> Option<String> {
        let c = command.trim().to_lowercase();
        if c.len() < 2 {
            return None;
        }
        self.avatar.as_ref()?.states.iter().find(|s| s.chat_command == c).map(|s| s.id.clone())
    }

    /// Called ~10x a second: handles "return after" timers and the AFK state.
    pub fn tick(&mut self, now: Instant) -> Vec<Value> {
        let mut ev = Vec::new();
        if let Some((when, back)) = self.return_to.clone() {
            if now >= when {
                self.return_to = None;
                if self.find_state(&back).is_some() {
                    ev.extend(self.switch_to(&back));
                }
            }
        }
        let afk = self.avatar.as_ref().and_then(|a| a.afk_state.clone().map(|s| (s, a.afk_seconds)));
        if let Some((afk_id, secs)) = afk {
            let last = *self.last_voice.get_or_insert(now);
            let quiet_for = now.saturating_duration_since(last);
            if self.afk_from.is_none()
                && !self.talking()
                && quiet_for >= Duration::from_secs(secs as u64)
                && self.state_id.as_deref() != Some(afk_id.as_str())
            {
                self.afk_from = self.state_id.clone();
                self.return_to = None;
                ev.extend(self.switch_to(&afk_id));
            }
        }
        ev
    }

    /// The state bound to a gamepad or mouse button, if any.
    pub fn state_for_input(&self, source: &str, key: &str) -> Option<String> {
        if key.is_empty() {
            return None;
        }
        self.avatar
            .as_ref()?
            .states
            .iter()
            .find(|s| match source {
                "gamepad" => s.gamepad == key,
                "mouse" => s.mouse == key,
                _ => false,
            })
            .map(|s| s.id.clone())
    }

    pub fn uses_mouse(&self) -> bool {
        self.avatar.as_ref().is_some_and(|a| a.states.iter().any(|s| !s.mouse.is_empty()))
    }

    pub fn step_state(&mut self, dir: i64) -> Option<Vec<Value>> {
        let a = self.avatar.as_ref()?;
        let n = a.states.len() as i64;
        if n == 0 {
            return None;
        }
        let i = a.states.iter().position(|s| Some(&s.id) == self.state_id.as_ref()).unwrap_or(0) as i64;
        let id = a.states[((i + dir) % n + n) as usize % n as usize].id.clone();
        self.set_state(&id)
    }

    fn talk_change(&mut self, f: impl FnOnce(&mut Self)) -> Vec<Value> {
        let before = self.talking();
        f(self);
        if self.talking() == before {
            return vec![];
        }
        self.last_voice = Some(Instant::now());
        let mut ev = vec![json!({ "event": "talking", "talking": self.talking() })];
        // Talking wakes the avatar up from AFK.
        if self.talking() {
            if let Some(prev) = self.afk_from.take() {
                if self.find_state(&prev).is_some() {
                    ev.extend(self.switch_to(&prev));
                }
            }
        }
        ev
    }

    pub fn set_mic_talking(&mut self, on: bool) -> Vec<Value> {
        self.talk_change(|e| e.mic_talking = on)
    }

    pub fn set_talk_override(&mut self, on: Option<bool>) -> Vec<Value> {
        self.talk_change(|e| e.talk_override = on)
    }

    pub fn set_muted(&mut self, on: bool) -> Vec<Value> {
        if self.muted == on {
            return vec![];
        }
        let mut ev = self.talk_change(|e| e.muted = on);
        ev.push(json!({ "event": "muted", "muted": on }));
        ev
    }

    /// Handles one client command. Returns (reply to that client, events for everyone).
    /// See docs/WEBSOCKET_API.md.
    pub fn handle_command(&mut self, cmd: &Value) -> (Value, Vec<Value>) {
        let name = cmd.get("cmd").and_then(Value::as_str).unwrap_or("");
        let ok = || json!({ "event": "ok", "cmd": name });
        let fail = |e: &str| json!({ "event": "error", "cmd": name, "error": e });
        let or_fail = |r: Option<Vec<Value>>, e: &str| match r {
            Some(ev) => (ok(), ev),
            None => (fail(e), vec![]),
        };
        match name {
            "getState" => (self.snapshot(), vec![]),
            "listStates" => {
                let states: Vec<Value> = self
                    .avatar
                    .iter()
                    .flat_map(|a| a.states.iter())
                    .map(|s| json!({ "id": s.id, "name": s.name }))
                    .collect();
                (json!({ "event": "states", "states": states }), vec![])
            }
            "setState" => {
                let r = cmd.get("id").or_else(|| cmd.get("name")).and_then(Value::as_str).unwrap_or("");
                let res = self.set_state(r);
                or_fail(res, "unknown state")
            }
            "nextState" => {
                let res = self.step_state(1);
                or_fail(res, "no states")
            }
            "prevState" => {
                let res = self.step_state(-1);
                or_fail(res, "no states")
            }
            "talk" => {
                let on = cmd.get("on").and_then(Value::as_bool);
                (ok(), self.set_talk_override(on))
            }
            "mute" => {
                let on = cmd.get("on").and_then(Value::as_bool).unwrap_or(true);
                (ok(), self.set_muted(on))
            }
            "toggleMute" => {
                let on = !self.muted;
                (ok(), self.set_muted(on))
            }
            "" => (fail("missing \"cmd\""), vec![]),
            other => (fail(&format!("unknown cmd \"{other}\"")), vec![]),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{normalize, Avatar, AvatarState};

    fn engine() -> Engine {
        let a = Avatar {
            states: vec![
                AvatarState { id: "s_a".into(), name: "Happy".into(), ..Default::default() },
                AvatarState { id: "s_b".into(), name: "Tilted".into(), ..Default::default() },
            ],
            ..Default::default()
        };
        let mut e = Engine::default();
        e.set_avatar(normalize(a, "a_test"));
        e
    }

    #[test]
    fn set_state_by_name_and_cycle() {
        let mut e = engine();
        assert_eq!(e.state_id.as_deref(), Some("s_a"));
        let (reply, ev) = e.handle_command(&json!({ "cmd": "setState", "name": "tilted" }));
        assert_eq!(reply["event"], "ok");
        assert_eq!(ev[0]["stateId"], "s_b");
        e.handle_command(&json!({ "cmd": "nextState" }));
        assert_eq!(e.state_id.as_deref(), Some("s_a"));
        e.handle_command(&json!({ "cmd": "prevState" }));
        assert_eq!(e.state_id.as_deref(), Some("s_b"));
        let (reply, _) = e.handle_command(&json!({ "cmd": "setState", "name": "nope" }));
        assert_eq!(reply["event"], "error");
    }

    #[test]
    fn talking_mute_and_push_to_talk() {
        let mut e = engine();
        assert_eq!(e.set_mic_talking(true).len(), 1);
        assert!(e.talking());
        e.set_muted(true);
        assert!(!e.talking());
        e.handle_command(&json!({ "cmd": "talk", "on": true }));
        assert!(e.talking(), "push-to-talk overrides mute");
        e.handle_command(&json!({ "cmd": "talk", "on": null }));
        assert!(!e.talking());
        e.handle_command(&json!({ "cmd": "toggleMute" }));
        assert!(e.talking());
    }

    #[test]
    fn normalize_rejects_path_escapes() {
        let mut s = AvatarState::default();
        s.images.idle = Some("../../secret.png".into());
        s.images.talk = Some("ok.png".into());
        let a = normalize(Avatar { states: vec![s], ..Default::default() }, "a_x");
        assert_eq!(a.states[0].images.idle, None);
        assert_eq!(a.states[0].images.talk.as_deref(), Some("ok.png"));
        assert_eq!(a.states[0].animation, "bounce");
        assert!(a.default_state.is_some());
    }

    #[test]
    fn return_after_and_afk() {
        let mut e = engine();
        if let Some(a) = e.avatar.as_mut() {
            a.states[1].return_after = 3;
            a.states[1].chat_command = "!tilted".into();
            a.afk_state = Some("s_b".into());
            a.afk_seconds = 60;
        }
        assert_eq!(e.state_for_chat("!TILTED").as_deref(), Some("s_b"));
        e.set_state("s_b");
        let later = Instant::now() + Duration::from_secs(4);
        e.last_voice = Some(later); // not AFK yet
        let ev = e.tick(later);
        assert_eq!(e.state_id.as_deref(), Some("s_a"), "timed state returned: {ev:?}");

        // 61 s of silence -> AFK state; talking -> back.
        let t0 = Instant::now();
        e.last_voice = Some(t0);
        e.tick(t0 + Duration::from_secs(61));
        assert_eq!(e.state_id.as_deref(), Some("s_b"));
        assert_eq!(e.afk_from.as_deref(), Some("s_a"));
        e.set_mic_talking(true);
        assert_eq!(e.state_id.as_deref(), Some("s_a"), "talking wakes from AFK");
    }

    #[test]
    fn gamepad_binding_and_effects_in_snapshot() {
        let mut e = engine();
        if let Some(a) = e.avatar.as_mut() {
            a.states[1].gamepad = "South".into();
            a.states[1].effects.dim_quiet = true;
        }
        assert_eq!(e.state_for_input("gamepad", "South").as_deref(), Some("s_b"));
        assert_eq!(e.state_for_input("gamepad", "North"), None);
        assert_eq!(e.state_for_input("mouse", "South"), None);
        assert!(!e.uses_mouse());
        assert_eq!(e.public_avatar()["states"][1]["effects"]["dimQuiet"], true);
    }
}
