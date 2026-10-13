mod audio;
mod clock;
mod input;
mod league;
mod log;
mod safe_file;
mod session;

use log::log;

use serde::{Deserialize, Serialize};
use session::{Recording, SessionMeta};
use std::{
    path::PathBuf,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{
    image::Image,
    menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, PhysicalPosition, WindowEvent,
};

/// What survives a restart. `armed` (auto-record) is the user's choice, so a
/// reboot must not quietly turn it back on or off.
#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
struct Settings {
    armed: bool,
    autostart_seeded: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { armed: true, autostart_seeded: false }
    }
}

impl Settings {
    /// Field by field: one unreadable value resets that field, not the file
    /// (DeetsMusic's parse_lenient). A whole-file `from_slice(..).unwrap_or_default()`
    /// would turn auto-record back on after any corruption.
    fn parse_lenient(bytes: &[u8]) -> Settings {
        let d = Settings::default();
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(bytes) else {
            log("[settings] unreadable settings.json; using defaults");
            return d;
        };
        Settings {
            armed: v.get("armed").and_then(|x| x.as_bool()).unwrap_or(d.armed),
            autostart_seeded: v.get("autostart_seeded").and_then(|x| x.as_bool()).unwrap_or(d.autostart_seeded),
        }
    }
}

/// The recorder. Armed = start a session whenever the game process appears
/// and close it when the process exits. "Record this game" / "Stop
/// recording" override that for the current game only.
struct Tracker {
    settings_path: PathBuf,
    settings: Mutex<Settings>,
    sessions_dir: PathBuf,
    rec: Mutex<Option<Recording>>,
    /// A game the user stopped by hand: auto-record leaves it alone until it exits.
    skip_pid: Mutex<Option<u32>>,
    last: Mutex<Option<SessionMeta>>,
    error: Mutex<Option<String>>,
}

impl Tracker {
    fn armed(&self) -> bool {
        self.settings.lock().unwrap().armed
    }

    fn save(&self) {
        let s = self.settings.lock().unwrap().clone();
        if let Ok(json) = serde_json::to_vec_pretty(&s) {
            if let Err(e) = safe_file::write_atomic(&self.settings_path, &json) {
                log(&format!("[settings] save failed: {e}"));
            }
        }
    }
}

/// The panel hides when it loses focus. A tray click that *caused* that blur
/// would otherwise re-show it instantly — remember when we last hid.
struct HiddenAt(Mutex<Option<Instant>>);

/// The tray icon, plain and with the recording dot, built once at startup.
struct Icons {
    idle: Image<'static>,
    rec: Image<'static>,
}

#[derive(Serialize)]
struct Live {
    dir: String,
    pid: u32,
    started_unix_ms: u64,
    events: u64,
}

#[derive(Serialize)]
struct Status {
    armed: bool,
    game_pid: Option<u32>,
    recording: Option<Live>,
    last: Option<SessionMeta>,
    error: Option<String>,
    sessions_dir: String,
}

// ── commands ──────────────────────────────────────────────────────────────
//
// A synchronous #[tauri::command] runs on the UI thread, and the panel
// freezes for as long as it takes (DeetsMusic froze a live release this
// way). Every command that can reach I/O — a session stop joins threads and
// writes files, autostart runs reg.exe, status walks the process list — is
// async and does its work in `blocking`.

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn status(app: AppHandle) -> Result<Status, String> {
    blocking(move || status_of(&app.state::<Tracker>())).await
}

fn status_of(t: &Tracker) -> Status {
    let recording = t.rec.lock().unwrap().as_ref().map(|r| Live {
        dir: dir_name(&r.dir),
        pid: r.pid,
        started_unix_ms: r.started_unix_ms,
        events: r.events(),
    });
    Status {
        armed: t.armed(),
        game_pid: league::find_game_pid(),
        recording,
        last: t.last.lock().unwrap().clone(),
        error: t.error.lock().unwrap().clone(),
        sessions_dir: t.sessions_dir.display().to_string(),
    }
}

#[tauri::command]
async fn set_armed(app: AppHandle, on: bool) -> Result<bool, String> {
    blocking(move || {
        arm(&app, on);
        on
    })
    .await
}

#[tauri::command]
async fn record_now(app: AppHandle) -> Result<(), String> {
    blocking(move || record_this_game(&app)).await?
}

#[tauri::command]
async fn stop_now(app: AppHandle) -> Result<(), String> {
    blocking(move || stop_this_game(&app)).await
}

#[tauri::command]
async fn open_sessions(app: AppHandle) -> Result<(), String> {
    blocking(move || explore(&app.state::<Tracker>().sessions_dir)).await?
}

#[tauri::command]
async fn autostart_get() -> Result<bool, String> {
    blocking(autostart_enabled).await
}

#[tauri::command]
async fn autostart_set(on: bool) -> Result<bool, String> {
    blocking(move || {
        autostart_write(on)?;
        log(&format!("[autostart] {} by hand", if on { "on" } else { "off" }));
        Ok(autostart_enabled())
    })
    .await?
}

#[tauri::command]
fn panel_hide(app: AppHandle) {
    hide_panel(&app);
}

#[tauri::command]
async fn app_quit(app: AppHandle) -> Result<(), String> {
    blocking(move || {
        finish(&app, "quit");
        app.exit(0);
    })
    .await
}

// ── sessions ──────────────────────────────────────────────────────────────

fn dir_name(p: &std::path::Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn explore(path: &std::path::Path) -> Result<(), String> {
    std::process::Command::new("explorer").arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// `why` goes to the log: "auto" (the watcher) or "hand" (a click).
fn begin(app: &AppHandle, pid: u32, why: &str) {
    let t = app.state::<Tracker>();
    match Recording::start(&t.sessions_dir, pid) {
        Ok(r) => {
            log(&format!("[session] start ({why}) pid {pid} → {}", dir_name(&r.dir)));
            *t.rec.lock().unwrap() = Some(r);
            *t.error.lock().unwrap() = None;
        }
        Err(e) => {
            log(&format!("[session] start failed ({why}) pid {pid}: {e}"));
            *t.error.lock().unwrap() = Some(e);
        }
    }
    refresh_tray(app);
}

/// `why`: "game exited", "hand", "disarmed", "game replaced", "quit".
fn finish(app: &AppHandle, why: &str) {
    let t = app.state::<Tracker>();
    let Some(r) = t.rec.lock().unwrap().take() else { return };
    match r.stop() {
        Ok(meta) => {
            let a = &meta.audio;
            log(&format!(
                "[session] stop ({why}) {}: {:.0} s audio, {:.1} s gap-filled, {} inputs{}",
                meta.dir,
                a.frames as f64 / a.sample_rate.max(1) as f64,
                a.gap_frames as f64 / a.sample_rate.max(1) as f64,
                meta.input.events,
                a.error.as_deref().map(|e| format!(", audio error: {e}")).unwrap_or_default(),
            ));
            *t.error.lock().unwrap() = meta.audio.error.clone();
            *t.last.lock().unwrap() = Some(meta);
        }
        Err(e) => {
            log(&format!("[session] stop failed ({why}): {e}"));
            *t.error.lock().unwrap() = Some(e);
        }
    }
    refresh_tray(app);
}

fn arm(app: &AppHandle, on: bool) {
    let t = app.state::<Tracker>();
    t.settings.lock().unwrap().armed = on;
    t.save();
    log(&format!("[armed] auto-record {}", if on { "on" } else { "off" }));
    // Disarming mid-game ends the session now, not at game exit.
    if !on {
        finish(app, "disarmed");
    }
    refresh_tray(app);
}

/// Record the running game even if auto-record is off or it was stopped by hand.
fn record_this_game(app: &AppHandle) -> Result<(), String> {
    let t = app.state::<Tracker>();
    if t.rec.lock().unwrap().is_some() {
        return Ok(());
    }
    let pid = league::find_game_pid().ok_or("League isn't running")?;
    *t.skip_pid.lock().unwrap() = None;
    begin(app, pid, "hand");
    let started = t.rec.lock().unwrap().is_some();
    let error = t.error.lock().unwrap().clone();
    match error {
        Some(e) if !started => Err(e),
        _ => Ok(()),
    }
}

/// Stop, and keep auto-record from starting this same game again.
fn stop_this_game(app: &AppHandle) {
    let t = app.state::<Tracker>();
    let pid = t.rec.lock().unwrap().as_ref().map(|r| r.pid);
    if pid.is_some() {
        *t.skip_pid.lock().unwrap() = pid;
    }
    finish(app, "hand");
}

/// Once a second: has the game started, ended, or been replaced?
fn watch(app: AppHandle) {
    let mut seen: Option<u32> = None;
    loop {
        thread::sleep(Duration::from_secs(1));
        let t = app.state::<Tracker>();
        let pid = league::find_game_pid();
        let current = t.rec.lock().unwrap().as_ref().map(|r| r.pid);
        let skipped = *t.skip_pid.lock().unwrap();
        match (pid, current) {
            (Some(p), Some(c)) if p != c => {
                finish(&app, "game replaced");
                if t.armed() {
                    begin(&app, p, "auto");
                }
            }
            (Some(p), None) if t.armed() && skipped != Some(p) => begin(&app, p, "auto"),
            (None, Some(_)) => finish(&app, "game exited"),
            _ => {}
        }
        if pid.is_none() {
            *t.skip_pid.lock().unwrap() = None;
        }
        // The menu's "Record this game" comes and goes with the game.
        if pid != seen {
            seen = pid;
            refresh_tray(&app);
        }
    }
}

// ── launch at startup (HKCU Run key, DeetsAirplay's) ──────────────────────

const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_VALUE: &str = "DeetsLeague Tracker";

fn reg(args: &[&str]) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("reg")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("reg.exe: {e}"))?;
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn autostart_enabled() -> bool {
    reg(&["query", RUN_KEY, "/v", RUN_VALUE]).map(|s| s.contains(RUN_VALUE)).unwrap_or(false)
}

fn autostart_write(on: bool) -> Result<(), String> {
    if on {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let cmd = format!("\"{}\"", exe.display());
        reg(&["add", RUN_KEY, "/v", RUN_VALUE, "/t", "REG_SZ", "/d", &cmd, "/f"])?;
    } else {
        reg(&["delete", RUN_KEY, "/v", RUN_VALUE, "/f"])?;
    }
    Ok(())
}

// ── tray + panel (DeetsRGB lineage) ───────────────────────────────────────

/// The app icon with a recording dot in the bottom-right corner. Drawn at
/// startup from the window icon, so there is no second icon file to keep in step.
fn with_dot(base: &Image<'_>) -> Image<'static> {
    let (w, h) = (base.width(), base.height());
    let mut px = base.rgba().to_vec();
    let r = w.min(h) as f32 * 0.24;
    let (cx, cy) = (w as f32 - r - 1.0, h as f32 - r - 1.0);
    for y in 0..h {
        for x in 0..w {
            let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            let rgba: Option<[u8; 4]> = if d <= r - 1.5 {
                Some([0xE5, 0x48, 0x4D, 0xFF]) // recording red
            } else if d <= r {
                Some([0xFF, 0xFF, 0xFF, 0xFF]) // a ring, so the dot reads on any taskbar
            } else {
                None
            };
            if let Some(c) = rgba {
                let i = ((y * w + x) * 4) as usize;
                px[i..i + 4].copy_from_slice(&c);
            }
        }
    }
    Image::new_owned(px, w, h)
}

/// Icon, tooltip and menu all follow the tracker's state. Called on every
/// change (start, stop, arm, the game appearing or leaving), never on a
/// timer: rebuilding a menu while it is open closes it.
fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id("main") else { return };
    let t = app.state::<Tracker>();
    let rec = t.rec.lock().unwrap().as_ref().map(|r| dir_name(&r.dir));
    let armed = t.armed();
    let game = league::find_game_pid();
    let last = t.last.lock().unwrap().as_ref().map(|m| t.sessions_dir.join(&m.dir));

    // "2026-10-13_19-04-12" → "19:04"
    let since = |d: &str| d.get(11..16).map(|s| s.replace('-', ":")).unwrap_or_default();
    let line = match (&rec, game) {
        (Some(d), _) => format!("● Recording since {}", since(d)),
        (None, Some(_)) => "League is running · not recording".into(),
        (None, None) if armed => "Waiting for a game".into(),
        (None, None) => "Auto-record is off".into(),
    };
    tray.set_tooltip(Some(format!("DeetsLeague Tracker · {line}"))).ok();
    let icons = app.state::<Icons>();
    tray.set_icon(Some(if rec.is_some() { icons.rec.clone() } else { icons.idle.clone() })).ok();

    let build = || -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
        let mut menu = MenuBuilder::new(app).item(&MenuItemBuilder::with_id("status", &line).enabled(false).build(app)?);
        if rec.is_some() {
            menu = menu.item(&MenuItemBuilder::with_id("stop", "Stop recording").build(app)?);
        } else if game.is_some() {
            menu = menu.item(&MenuItemBuilder::with_id("record", "Record this game").build(app)?);
        }
        menu = menu
            .separator()
            .item(&CheckMenuItemBuilder::with_id("armed", "Auto-record games").checked(armed).build(app)?);
        if last.is_some() {
            menu = menu.item(&MenuItemBuilder::with_id("last", "Open last session").build(app)?);
        }
        menu.item(&MenuItemBuilder::with_id("sessions", "Open sessions folder").build(app)?)
            .separator()
            .item(&MenuItemBuilder::with_id("open", "Open tracker").build(app)?)
            .item(&MenuItemBuilder::with_id("quit", "Quit tracker").build(app)?)
            .build()
    };
    match build() {
        Ok(m) => {
            tray.set_menu(Some(m)).ok();
        }
        Err(e) => log(&format!("[tray] menu build failed: {e}")),
    }
}

fn on_menu(app: &AppHandle, id: &str) {
    let t = app.state::<Tracker>();
    match id {
        "record" => {
            if let Err(e) = record_this_game(app) {
                log(&format!("[record] {e}"));
            }
        }
        "stop" => stop_this_game(app),
        "armed" => arm(app, !t.armed()),
        "last" => {
            if let Some(m) = t.last.lock().unwrap().as_ref() {
                explore(&t.sessions_dir.join(&m.dir)).ok();
            }
        }
        "sessions" => {
            explore(&t.sessions_dir).ok();
        }
        "open" => show_panel(app, None),
        "quit" => {
            finish(app, "quit");
            app.exit(0);
        }
        _ => {}
    }
}

fn hide_panel(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        w.hide().ok();
        *app.state::<HiddenAt>().0.lock().unwrap() = Some(Instant::now());
    }
}

/// Show the panel with its bottom-right corner at the tray click, kept on-screen.
fn show_panel(app: &AppHandle, at: Option<PhysicalPosition<f64>>) {
    let Some(w) = app.get_webview_window("main") else { return };
    if let Some(p) = at {
        let size = w.outer_size().unwrap_or_default();
        let (mut x, mut y) = (p.x - size.width as f64, p.y - size.height as f64 - 8.0);
        if let Ok(Some(mon)) = app.monitor_from_point(p.x, p.y) {
            let (mp, ms) = (mon.position(), mon.size());
            x = x.max(mp.x as f64).min((mp.x + ms.width as i32) as f64 - size.width as f64);
            y = y.max(mp.y as f64);
        }
        w.set_position(PhysicalPosition::new(x, y)).ok();
    }
    w.show().ok();
    w.set_focus().ok();
}

fn toggle_panel(app: &AppHandle, at: PhysicalPosition<f64>) {
    let visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if visible {
        hide_panel(app);
        return;
    }
    // The click that just blurred (and hid) the panel must not re-open it.
    let just_hid = app
        .state::<HiddenAt>()
        .0
        .lock()
        .unwrap()
        .map(|t| t.elapsed() < Duration::from_millis(300))
        .unwrap_or(false);
    if !just_hid {
        show_panel(app, Some(at));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(HiddenAt(Mutex::new(None)))
        .setup(|app| {
            let sessions_dir = app.path().app_local_data_dir().expect("local data dir").join("sessions");
            std::fs::create_dir_all(&sessions_dir).ok();
            let data = app.path().app_data_dir().expect("app data dir");
            std::fs::create_dir_all(&data).ok();
            log::init(data.clone());
            log(&format!("[start] DeetsLeague Tracker {}", app.package_info().version));
            let settings_path = data.join("settings.json");
            let settings = std::fs::read(&settings_path)
                .map(|b| Settings::parse_lenient(&b))
                .unwrap_or_default();
            app.manage(Tracker {
                settings_path,
                settings: Mutex::new(settings),
                sessions_dir,
                rec: Mutex::new(None),
                skip_pid: Mutex::new(None),
                last: Mutex::new(None),
                error: Mutex::new(None),
            });

            // First run of an INSTALLED build enrols in Launch-at-startup once; the
            // title-menu toggle owns it from then on. Dev builds never touch the key.
            #[cfg(not(debug_assertions))]
            {
                let t = app.state::<Tracker>();
                let seeded = t.settings.lock().unwrap().autostart_seeded;
                if !seeded {
                    match autostart_write(true) {
                        Ok(()) => log("[autostart] on (first installed run)"),
                        Err(e) => log(&format!("[autostart] first-run enrol failed: {e}")),
                    }
                    t.settings.lock().unwrap().autostart_seeded = true;
                    t.save();
                }
            }

            let base = app.default_window_icon().expect("window icon").clone();
            app.manage(Icons { rec: with_dot(&base), idle: base.to_owned() });

            TrayIconBuilder::with_id("main")
                .icon(app.state::<Icons>().idle.clone())
                .tooltip("DeetsLeague Tracker")
                .show_menu_on_left_click(false)
                // Menu events arrive on the UI thread; Stop and Quit join threads
                // and write files, so every item runs on the blocking pool.
                .on_menu_event(|app, ev| {
                    let (app, id) = (app.clone(), ev.id().as_ref().to_string());
                    tauri::async_runtime::spawn_blocking(move || on_menu(&app, &id));
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        position,
                        ..
                    } = ev
                    {
                        toggle_panel(tray.app_handle(), position);
                    }
                })
                .build(app)?;
            refresh_tray(app.handle());

            let handle = app.handle().clone();
            thread::Builder::new().name("game-watch".into()).spawn(move || watch(handle))?;

            #[cfg(debug_assertions)]
            if std::env::var_os("DEETS_NO_DEVTOOLS").is_none() {
                if let Some(win) = app.get_webview_window("main") {
                    win.open_devtools();
                }
            }
            Ok(())
        })
        .on_window_event(|win, ev| match ev {
            // Closing the panel hides it; the tray menu owns Quit.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                hide_panel(win.app_handle());
            }
            // A tray popover: clicking anywhere else dismisses it. Devtools steal focus in
            // dev, so the popover behaviour is release-only.
            #[cfg(not(debug_assertions))]
            WindowEvent::Focused(false) => hide_panel(win.app_handle()),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            status,
            set_armed,
            record_now,
            stop_now,
            open_sessions,
            autostart_get,
            autostart_set,
            panel_hide,
            app_quit,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // A session must close cleanly or its WAV header and session.json are never written.
            if let tauri::RunEvent::Exit = event {
                finish(app, "quit");
            }
        });
}
