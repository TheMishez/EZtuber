//! State shared between the Tauri side, the hotkeys and the local server threads.
//! Tauri-free so the core can be unit tested.

use crate::engine::Engine;
use crate::settings::Settings;
use crate::store::Store;
use crate::ws::Out;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Mutex, MutexGuard, OnceLock};

pub struct Core {
    pub engine: Engine,
    pub settings: Settings,
    pub settings_path: PathBuf,
    pub store: Store,
    pub port: u16,
    pub hotkey_errors: Vec<String>,
    /// Last Twitch reader status event, so the UI can show it on load.
    pub twitch_status: Value,
}

type EmitFn = Box<dyn Fn(&Value) + Send + Sync>;

/// Fans events out to every WebSocket client and to the control panel.
#[derive(Default)]
pub struct Hub {
    clients: Mutex<Vec<(u64, Sender<Out>)>>,
    next_id: AtomicU64,
    emit: OnceLock<EmitFn>,
}

impl Hub {
    pub fn set_emitter(&self, f: EmitFn) {
        let _ = self.emit.set(f);
    }

    pub fn add_client(&self, tx: Sender<Out>) -> u64 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.clients.lock().unwrap().push((id, tx));
        id
    }

    pub fn remove_client(&self, id: u64) {
        self.clients.lock().unwrap().retain(|(i, _)| *i != id);
    }

    pub fn client_count(&self) -> usize {
        self.clients.lock().unwrap().len()
    }

    pub fn publish(&self, events: Vec<Value>) {
        if events.is_empty() {
            return;
        }
        let mut clients = self.clients.lock().unwrap();
        for ev in &events {
            let text = ev.to_string();
            clients.retain(|(_, tx)| tx.send(Out::Text(text.clone())).is_ok());
            if let Some(emit) = self.emit.get() {
                emit(ev);
            }
        }
    }
}

pub struct Shared {
    pub core: Mutex<Core>,
    pub hub: Hub,
}

impl Shared {
    pub fn lock(&self) -> MutexGuard<'_, Core> {
        // A panic in one thread shouldn't brick the app; recover the data.
        self.core.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Runs `f` on the engine, then broadcasts whatever it changed.
    pub fn with_engine<T>(&self, f: impl FnOnce(&mut Engine) -> (T, Vec<Value>)) -> T {
        let (out, events) = {
            let mut core = self.lock();
            f(&mut core.engine)
        };
        self.hub.publish(events);
        out
    }
}
