mod engine;
mod mouse;
mod server;
mod settings;
mod shared;
mod store;
mod ws;

use serde_json::{json, Value};
use settings::Settings;
use shared::{Core, Hub, Shared};
use std::sync::{Arc, Mutex};
use store::{Avatar, Store};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;

type Sh<'a> = State<'a, Arc<Shared>>;

fn init_payload(core: &Core) -> Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "settings": core.settings,
        "avatars": core.store.list(),
        "avatar": core.engine.avatar,
        "snapshot": core.engine.snapshot(),
        "port": core.port,
        "overlayUrl": format!("http://127.0.0.1:{}/overlay/", core.port),
        "wsUrl": format!("ws://127.0.0.1:{}/ws", core.port),
        "hotkeyErrors": core.hotkey_errors,
        "premades": serde_json::from_str::<Value>(store::PREMADE_INDEX).unwrap_or(Value::Null),
    })
}

/// (Re)registers every global hotkey: one per avatar state, plus mute and push-to-talk.
fn register_hotkeys(app: &AppHandle) {
    let shared = app.state::<Arc<Shared>>().inner().clone();
    let (states, mute, ptt) = {
        let core = shared.lock();
        let states: Vec<(String, String, String)> = core
            .engine
            .avatar
            .iter()
            .flat_map(|a| a.states.iter())
            .filter(|s| !s.hotkey.trim().is_empty())
            .map(|s| (s.id.clone(), s.name.clone(), s.hotkey.trim().to_string()))
            .collect();
        (states, core.settings.mute_hotkey.trim().to_string(), core.settings.ptt_hotkey.trim().to_string())
    };

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut errors = Vec::new();

    for (id, name, hk) in states {
        let sh = shared.clone();
        let r = gs.on_shortcut(hk.as_str(), move |_app, _sc, ev| {
            if ev.state == ShortcutState::Pressed {
                sh.with_engine(|e| ((), e.set_state(&id).unwrap_or_default()));
            }
        });
        if let Err(e) = r {
            errors.push(format!("{name} ({hk}): {e}"));
        }
    }
    if !mute.is_empty() {
        let sh = shared.clone();
        if let Err(e) = gs.on_shortcut(mute.as_str(), move |_app, _sc, ev| {
            if ev.state == ShortcutState::Pressed {
                sh.with_engine(|e| {
                    let on = !e.muted;
                    ((), e.set_muted(on))
                });
            }
        }) {
            errors.push(format!("Mute ({mute}): {e}"));
        }
    }
    if !ptt.is_empty() {
        let sh = shared.clone();
        if let Err(e) = gs.on_shortcut(ptt.as_str(), move |_app, _sc, ev| {
            let on = if ev.state == ShortcutState::Pressed { Some(true) } else { None };
            sh.with_engine(|e| ((), e.set_talk_override(on)));
        }) {
            errors.push(format!("Push-to-talk ({ptt}): {e}"));
        }
    }
    shared.lock().hotkey_errors = errors;
    let needs_mouse = shared.lock().engine.uses_mouse();
    if needs_mouse {
        ensure_mouse(&shared);
    }
}

/// A gamepad or mouse button was pressed: tell the UI (for Learn) and switch state if bound.
fn on_input(shared: &Shared, source: &str, key: &str) {
    shared.hub.publish(vec![json!({ "event": "input", "source": source, "key": key })]);
    shared.with_engine(|e| {
        let ev = e.state_for_input(source, key).and_then(|id| e.set_state(&id)).unwrap_or_default();
        ((), ev)
    });
}

/// Starts the mouse-button listener (once). Only called when it's actually needed.
fn ensure_mouse(shared: &Arc<Shared>) -> bool {
    static STARTED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *STARTED.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<&'static str>();
        let sh = shared.clone();
        let _ = std::thread::Builder::new().name("ez-mouse-events".into()).spawn(move || {
            for key in rx {
                on_input(&sh, "mouse", key);
            }
        });
        mouse::start(tx)
    })
}

/// Polls gamepads (XInput / Windows.Gaming.Input) on a background thread, so it works
/// while the window is minimized. Every press is broadcast as an "input" event (used by
/// the Learn button) and switches to any state bound to that button.
fn spawn_gamepad_thread(shared: Arc<Shared>) {
    std::thread::Builder::new()
        .name("ez-gamepad".into())
        .spawn(move || {
            let Ok(mut pads) = gilrs::Gilrs::new() else { return };
            loop {
                while let Some(gilrs::Event { event, .. }) = pads.next_event() {
                    if let gilrs::EventType::ButtonPressed(button, _) = event {
                        if button == gilrs::Button::Unknown {
                            continue;
                        }
                        on_input(&shared, "gamepad", &format!("{button:?}"));
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
        })
        .ok();
}

fn activate_avatar(app: &AppHandle, a: Avatar) -> Result<(), String> {
    let shared = app.state::<Arc<Shared>>().inner().clone();
    {
        let mut core = shared.lock();
        core.settings.active_avatar_id = Some(a.id.clone());
        let path = core.settings_path.clone();
        core.settings.save(&path)?;
    }
    shared.with_engine(|e| ((), e.set_avatar(a)));
    register_hotkeys(app);
    Ok(())
}

#[tauri::command]
fn get_init(shared: Sh<'_>) -> Value {
    init_payload(&shared.lock())
}

#[tauri::command]
fn save_settings(app: AppHandle, shared: Sh<'_>, settings: Settings) -> Result<Value, String> {
    {
        let mut core = shared.lock();
        let path = core.settings_path.clone();
        // The active avatar is managed by select_avatar; keep the stored one.
        let active = core.settings.active_avatar_id.clone();
        core.settings = Settings { active_avatar_id: active, ..settings };
        core.settings.save(&path)?;
    }
    register_hotkeys(&app);
    Ok(init_payload(&shared.lock()))
}

#[tauri::command]
fn select_avatar(app: AppHandle, shared: Sh<'_>, id: String) -> Result<Value, String> {
    let a = shared.lock().store.load(&id)?;
    activate_avatar(&app, a)?;
    Ok(init_payload(&shared.lock()))
}

/// New avatar: blank (premade = null) or a copy of a bundled premade.
#[tauri::command]
fn create_avatar(app: AppHandle, shared: Sh<'_>, name: String, premade: Option<String>) -> Result<Value, String> {
    let a = shared.lock().store.create(&name, premade.as_deref())?;
    activate_avatar(&app, a)?;
    Ok(init_payload(&shared.lock()))
}

#[tauri::command]
fn delete_avatar(app: AppHandle, shared: Sh<'_>, id: String) -> Result<Value, String> {
    let next = {
        let core = shared.lock();
        let list = core.store.list();
        if list.len() <= 1 {
            return Err("You need at least one avatar.".into());
        }
        core.store.remove(&id)?;
        let next_id = list.into_iter().find(|a| a.id != id).map(|a| a.id).unwrap_or_default();
        core.store.load(&next_id)?
    };
    activate_avatar(&app, next)?;
    Ok(init_payload(&shared.lock()))
}

#[tauri::command]
fn save_avatar(app: AppHandle, shared: Sh<'_>, avatar: Avatar) -> Result<Value, String> {
    let saved = {
        let core = shared.lock();
        if core.engine.avatar.as_ref().map(|a| &a.id) != Some(&avatar.id) {
            return Err("That avatar isn't the active one.".into());
        }
        core.store.save(avatar)?
    };
    shared.with_engine(|e| ((), e.set_avatar(saved)));
    register_hotkeys(&app);
    Ok(init_payload(&shared.lock()))
}

/// Opens a file picker and copies the chosen image into the active avatar's folder.
#[tauri::command]
async fn import_image(app: AppHandle) -> Result<Option<String>, String> {
    let Some(picked) = app
        .dialog()
        .file()
        .set_title("Choose an image")
        .add_filter("Images", store::IMAGE_EXT)
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let shared = app.state::<Arc<Shared>>().inner().clone();
    let core = shared.lock();
    let id = core.engine.avatar.as_ref().map(|a| a.id.clone()).ok_or("no active avatar")?;
    core.store.import_image(&id, &path).map(Some)
}

/// Learn button for mouse triggers: make sure the listener is running.
#[tauri::command]
fn start_mouse_listener(shared: Sh<'_>) -> bool {
    ensure_mouse(shared.inner())
}

#[derive(serde::Deserialize)]
struct ImportFile {
    name: String,
    /// base64
    data: String,
}

/// Picks a text file (e.g. a PNGTuber Plus .save) and returns its name and contents.
#[tauri::command]
async fn pick_text_file(app: AppHandle, title: String, filter_name: String, extensions: Vec<String>) -> Result<Option<Value>, String> {
    let exts: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let Some(picked) = app.dialog().file().set_title(title).add_filter(filter_name, &exts).blocking_pick_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > 512 * 1024 * 1024 {
        return Err("That file is over 512 MB.".into());
    }
    let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Some(json!({ "name": name, "text": text })))
}

/// Saves an avatar built by an importer in the UI and switches to it.
#[tauri::command]
async fn import_avatar(app: AppHandle, avatar: Avatar, files: Vec<ImportFile>) -> Result<Value, String> {
    let decoded = files
        .into_iter()
        .map(|f| store::base64_decode(&f.data).map(|b| (f.name, b)))
        .collect::<Result<Vec<_>, _>>()?;
    let shared = app.state::<Arc<Shared>>().inner().clone();
    let a = shared.lock().store.create_with_files(avatar, &decoded)?;
    activate_avatar(&app, a)?;
    let payload = init_payload(&shared.lock());
    Ok(payload)
}

#[tauri::command]
fn set_mic_talking(shared: Sh<'_>, on: bool) {
    shared.with_engine(|e| ((), e.set_mic_talking(on)));
}

#[tauri::command]
fn set_state(shared: Sh<'_>, id: String) -> bool {
    shared.with_engine(|e| match e.set_state(&id) {
        Some(ev) => (true, ev),
        None => (false, vec![]),
    })
}

#[tauri::command]
fn set_muted(shared: Sh<'_>, on: bool) {
    shared.with_engine(|e| ((), e.set_muted(on)));
}

#[tauri::command]
async fn toggle_overlay_window(app: AppHandle) -> Result<bool, String> {
    if let Some(w) = app.get_webview_window("overlay") {
        w.close().map_err(|e| e.to_string())?;
        return Ok(false);
    }
    let (port, bg) = {
        let shared = app.state::<Arc<Shared>>();
        let core = shared.lock();
        (core.port, core.settings.overlay_bg.trim_start_matches('#').to_string())
    };
    let url = format!("http://127.0.0.1:{port}/overlay/?window=1&bg={bg}");
    let builder = WebviewWindowBuilder::new(&app, "overlay", WebviewUrl::External(url.parse::<tauri::Url>().map_err(|e| format!("{e}"))?))
        .title("EZ Tuber Avatar")
        .inner_size(420.0, 420.0)
        .decorations(false)
        .always_on_top(true)
        .shadow(false);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.transparent(true);
    builder.build().map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn open_avatar_folder(app: AppHandle, shared: Sh<'_>) -> Result<(), String> {
    let dir = {
        let core = shared.lock();
        let id = core.engine.avatar.as_ref().map(|a| a.id.clone()).ok_or("no active avatar")?;
        core.store.dir(&id).ok_or("bad avatar id")?
    };
    app.opener()
        .open_path(dir.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            let settings_path = data.join("settings.json");
            let mut settings = Settings::load(&settings_path);
            let store = Store::new(data.join("avatars"))?;

            if store.list().is_empty() {
                store.create("", Some("ez-blob"))?;
            }
            let avatar = settings
                .active_avatar_id
                .as_deref()
                .and_then(|id| store.load(id).ok())
                .or_else(|| store.list().first().and_then(|a| store.load(&a.id).ok()))
                .ok_or("could not load any avatar")?;
            settings.active_avatar_id = Some(avatar.id.clone());
            let _ = settings.save(&settings_path);

            let mut engine = engine::Engine::default();
            engine.set_avatar(avatar);
            let preferred_port = settings.port;
            let shared = Arc::new(Shared {
                core: Mutex::new(Core { engine, settings, settings_path, store, port: 0, hotkey_errors: vec![] }),
                hub: Hub::default(),
            });

            let handle = app.handle().clone();
            shared.hub.set_emitter(Box::new(move |ev| {
                let _ = handle.emit("ez", ev.clone());
            }));
            let port = server::start(shared.clone(), preferred_port)?;
            shared.lock().port = port;

            spawn_gamepad_thread(shared.clone());
            app.manage(shared);
            register_hotkeys(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_init,
            save_settings,
            select_avatar,
            create_avatar,
            delete_avatar,
            save_avatar,
            import_image,
            set_mic_talking,
            start_mouse_listener,
            pick_text_file,
            import_avatar,
            set_state,
            set_muted,
            toggle_overlay_window,
            open_avatar_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running EZ Tuber");
}
