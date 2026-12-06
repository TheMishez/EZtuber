mod engine;
mod mouse;
mod server;
mod settings;
mod shared;
mod store;
mod twitch;
mod ws;

use serde_json::{json, Value};
use settings::Settings;
use shared::{Core, Hub, Shared};
use std::sync::{Arc, Mutex};
use store::{Avatar, Store};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_autostart::ManagerExt;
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
        "twitch": core.twitch_status,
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
        let mut settings = Settings { active_avatar_id: active, ..settings };
        settings.twitch_channel = twitch::clean_channel(&settings.twitch_channel);
        settings.twitch_cooldown = settings.twitch_cooldown.min(3600);
        let twitch_changed = (core.settings.twitch_enabled, &core.settings.twitch_channel)
            != (settings.twitch_enabled, &settings.twitch_channel);
        let autostart_changed = core.settings.autostart != settings.autostart;
        core.settings = settings;
        core.settings.save(&path)?;
        drop(core);
        if twitch_changed {
            apply_twitch(&app);
        }
        if autostart_changed {
            apply_autostart(&app);
        }
    }
    register_hotkeys(&app);
    Ok(init_payload(&shared.lock()))
}

fn apply_autostart(app: &AppHandle) {
    let want = app.state::<Arc<Shared>>().lock().settings.autostart;
    let al = app.autolaunch();
    let _ = if want { al.enable() } else { al.disable() };
}

/// (Re)starts or stops the Twitch chat reader to match the settings.
fn apply_twitch(app: &AppHandle) {
    let shared = app.state::<Arc<Shared>>().inner().clone();
    let (enabled, channel) = {
        let core = shared.lock();
        (core.settings.twitch_enabled, core.settings.twitch_channel.clone())
    };
    if !enabled || !twitch::valid_channel(&channel) {
        twitch::stop();
        let status = if enabled { "error" } else { "off" };
        let ev = json!({ "event": "twitch", "status": status, "detail": if enabled { "Enter a valid channel name" } else { "" } });
        shared.lock().twitch_status = ev.clone();
        shared.hub.publish(vec![ev]);
        return;
    }
    let sh_status = shared.clone();
    let sh_msg = shared.clone();
    let last_switch: Mutex<Option<std::time::Instant>> = Mutex::new(None);
    twitch::start(
        channel,
        move |status, detail| {
            let ev = json!({ "event": "twitch", "status": status, "detail": detail });
            sh_status.lock().twitch_status = ev.clone();
            sh_status.hub.publish(vec![ev]);
        },
        move |msg| {
            let Some(word) = msg.text.split_whitespace().next() else { return };
            if !word.starts_with('!') {
                return;
            }
            let (who, cooldown) = {
                let core = sh_msg.lock();
                (core.settings.twitch_who.clone(), core.settings.twitch_cooldown)
            };
            if !twitch::allowed(&msg.badges, &who) {
                return;
            }
            let mut last = last_switch.lock().unwrap_or_else(|p| p.into_inner());
            let cooled = last.map_or(true, |t| t.elapsed().as_secs() >= cooldown as u64);
            // The broadcaster skips the cooldown.
            if !cooled && !msg.badges.iter().any(|b| b == "broadcaster") {
                return;
            }
            let switched = sh_msg.with_engine(|e| match e.state_for_chat(word).and_then(|id| e.set_state(&id)) {
                Some(ev) => (true, ev),
                None => (false, vec![]),
            });
            if switched {
                *last = Some(std::time::Instant::now());
                sh_msg.hub.publish(vec![json!({ "event": "chat", "user": msg.user, "command": word.to_lowercase() })]);
            }
        },
    );
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let show = MenuItem::with_id(app, "show", "Open EZ Tuber", true, None::<&str>)?;
    let mute = MenuItem::with_id(app, "mute", "Mute / unmute", true, None::<&str>)?;
    let overlay = MenuItem::with_id(app, "overlay", "Show / hide avatar window", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit EZ Tuber", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &mute, &overlay, &sep, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("EZ Tuber")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main(app),
            "mute" => {
                let sh = app.state::<Arc<Shared>>().inner().clone();
                sh.with_engine(|e| {
                    let on = !e.muted;
                    ((), e.set_muted(on))
                });
            }
            "overlay" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = toggle_overlay_window(app).await;
                });
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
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

/// Saves the active avatar as a single shareable .ezavatar file (JSON + base64 images).
#[tauri::command]
async fn export_avatar(app: AppHandle) -> Result<Option<String>, String> {
    let shared = app.state::<Arc<Shared>>().inner().clone();
    let (avatar, dir) = {
        let core = shared.lock();
        let a = core.engine.avatar.clone().ok_or("no active avatar")?;
        let dir = core.store.dir(&a.id).ok_or("bad avatar id")?;
        (a, dir)
    };
    let mut files = serde_json::Map::new();
    for s in &avatar.states {
        for f in [&s.images.idle, &s.images.talk, &s.images.idle_blink, &s.images.talk_blink].into_iter().flatten() {
            if !files.contains_key(f) {
                let bytes = std::fs::read(dir.join(f)).map_err(|e| format!("{f}: {e}"))?;
                files.insert(f.clone(), json!(ws::base64(&bytes)));
            }
        }
    }
    let mut shareable = avatar.clone();
    for s in shareable.states.iter_mut() {
        s.hotkey.clear(); // hotkeys are personal; don't hand them to someone else
    }
    let pack = json!({ "format": "eztuber-avatar-pack", "version": 1, "avatar": shareable, "files": files });
    let safe: String = avatar.name.chars().map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' { c } else { '-' }).collect();
    let Some(target) = app
        .dialog()
        .file()
        .set_title("Export avatar")
        .set_file_name(format!("{}.ezavatar", safe.trim()))
        .add_filter("EZ Tuber avatar", &["ezavatar"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = target.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, pack.to_string()).map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Opens a link from the app (only EZ Tuber's own GitHub pages).
#[tauri::command]
fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/TheMishez/eztuber") && !url.starts_with("https://github.com/TheMishez/EZtuber") {
        return Err("blocked link".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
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
        // Must be first: a second launch just brings the running one to the front.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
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
                core: Mutex::new(Core { engine, settings, settings_path, store, port: 0, hotkey_errors: vec![], twitch_status: json!({ "status": "off", "detail": "" }) }),
                hub: Hub::default(),
            });

            let handle = app.handle().clone();
            shared.hub.set_emitter(Box::new(move |ev| {
                let _ = handle.emit("ez", ev.clone());
            }));
            let port = server::start(shared.clone(), preferred_port)?;
            shared.lock().port = port;

            spawn_gamepad_thread(shared.clone());

            // Timed states ("return after N s") and the AFK state.
            let ticker = shared.clone();
            std::thread::Builder::new().name("ez-tick".into()).spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_millis(100));
                ticker.with_engine(|e| ((), e.tick(std::time::Instant::now())));
            })?;

            let start_hidden = shared.lock().settings.start_minimized;
            app.manage(shared.clone());
            register_hotkeys(app.handle());
            if let Err(e) = build_tray(app) {
                eprintln!("tray unavailable: {e}");
            }
            // Keep the stored setting in sync with what Windows actually has.
            if let Ok(on) = app.autolaunch().is_enabled() {
                shared.lock().settings.autostart = on;
            }
            apply_twitch(app.handle());
            if !start_hidden {
                show_main(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let to_tray = app.try_state::<Arc<Shared>>().map(|s| s.lock().settings.close_to_tray).unwrap_or(false);
                if to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    app.exit(0);
                }
            }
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
            export_avatar,
            open_link,
        ])
        .run(tauri::generate_context!())
        .expect("error while running EZ Tuber");
}
