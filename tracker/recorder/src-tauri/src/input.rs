//! Global low-level keyboard + mouse hooks, observe-only (every event is passed
//! straight on with `CallNextHookEx`; nothing is blocked or injected).
//!
//! Privacy is structural, not a setting: the hooks exist only while a session
//! is recording, an event is kept only when League's game window is in the
//! foreground, and only the keys `key_name` knows are ever written. Typing in
//! Discord mid-game logs nothing. This must never become a keylogger.

use crate::{clock, league};
use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicU32, AtomicU64, Ordering},
        mpsc::{self, Sender},
        Mutex,
    },
    thread::{self, JoinHandle},
};
use windows::Win32::{
    Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM},
    System::{LibraryLoader::GetModuleHandleW, Threading::GetCurrentThreadId},
    UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetMessageW, PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx,
        HC_ACTION, KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP,
        WM_LBUTTONDOWN, WM_LBUTTONUP, WM_QUIT, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
    },
};

#[derive(Serialize, Clone, Debug)]
pub struct InputEvent {
    /// Performance-counter time, 100 ns ticks (see clock.rs).
    pub t: u64,
    /// `key_down` | `key_up` | `mouse_down` | `mouse_up` | `label`
    pub kind: &'static str,
    pub key: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y: Option<i32>,
}

/// The game's pid while recording; 0 means "drop everything".
static GAME_PID: AtomicU32 = AtomicU32::new(0);
static SINK: Mutex<Option<Sender<InputEvent>>> = Mutex::new(None);
/// Keys currently held, so auto-repeat key_downs are dropped.
static HELD: Mutex<[bool; 256]> = Mutex::new([false; 256]);
/// Events kept this session, for the panel.
pub static COUNT: AtomicU64 = AtomicU64::new(0);

enum Key {
    Game(&'static str),
    /// Practice Tool labelling: tags the most recent cast attempt.
    Label(&'static str),
}

/// The whitelist. Abilities, summoners, item slots — and the label keys.
/// Numpad keys are unbound in League by default, so they are free for labels.
fn key_name(vk: u32) -> Option<Key> {
    Some(match vk {
        0x51 => Key::Game("Q"),
        0x57 => Key::Game("W"),
        0x45 => Key::Game("E"),
        0x52 => Key::Game("R"),
        0x44 => Key::Game("D"),
        0x46 => Key::Game("F"),
        0x31 => Key::Game("1"),
        0x32 => Key::Game("2"),
        0x33 => Key::Game("3"),
        0x34 => Key::Game("4"),
        0x35 => Key::Game("5"),
        0x36 => Key::Game("6"),
        0x37 => Key::Game("7"),
        0x61 => Key::Label("hit"),  // Numpad 1
        0x62 => Key::Label("miss"), // Numpad 2
        0x60 => Key::Label("skip"), // Numpad 0 — "don't count that one"
        _ => return None,
    })
}

fn emit(ev: InputEvent) {
    if let Some(tx) = SINK.lock().unwrap().as_ref() {
        if tx.send(ev).is_ok() {
            COUNT.fetch_add(1, Ordering::Relaxed);
        }
    }
}

/// Only keep input aimed at the game.
fn game_focused() -> bool {
    let pid = GAME_PID.load(Ordering::Relaxed);
    pid != 0 && league::foreground_pid() == pid
}

fn on_key(vk: u32, msg: u32) {
    let down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
    let up = msg == WM_KEYUP || msg == WM_SYSKEYUP;
    if !(down || up) {
        return;
    }
    let Some(key) = key_name(vk) else { return };
    {
        let mut held = HELD.lock().unwrap();
        let slot = &mut held[(vk & 0xff) as usize];
        if down && *slot {
            return; // auto-repeat
        }
        *slot = down;
    }
    if !game_focused() {
        return;
    }
    let t = clock::now_100ns();
    match key {
        Key::Game(name) => emit(InputEvent { t, kind: if down { "key_down" } else { "key_up" }, key: name, x: None, y: None }),
        Key::Label(name) if down => emit(InputEvent { t, kind: "label", key: name, x: None, y: None }),
        Key::Label(_) => {}
    }
}

fn on_mouse(msg: u32, x: i32, y: i32) {
    let (kind, key) = match msg {
        WM_LBUTTONDOWN => ("mouse_down", "left"),
        WM_LBUTTONUP => ("mouse_up", "left"),
        WM_RBUTTONDOWN => ("mouse_down", "right"),
        WM_RBUTTONUP => ("mouse_up", "right"),
        _ => return, // moves are not logged — far too many, and not needed yet
    };
    if !game_focused() {
        return;
    }
    emit(InputEvent { t: clock::now_100ns(), kind, key, x: Some(x), y: Some(y) });
}

// Hook procs must return fast — Windows silently drops a hook that stalls.
// Both do a lock, a foreground check and a channel send; the file write
// happens on the session's writer thread.
unsafe extern "system" fn keyboard_proc(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let k = unsafe { &*(l.0 as *const KBDLLHOOKSTRUCT) };
        on_key(k.vkCode, w.0 as u32);
    }
    unsafe { CallNextHookEx(None, code, w, l) }
}

unsafe extern "system" fn mouse_proc(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let m = unsafe { &*(l.0 as *const MSLLHOOKSTRUCT) };
        on_mouse(w.0 as u32, m.pt.x, m.pt.y);
    }
    unsafe { CallNextHookEx(None, code, w, l) }
}

/// The installed hooks. Low-level hooks are called on the thread that
/// installed them, which must pump messages — so they get their own thread,
/// ended by posting it WM_QUIT.
pub struct Hooks {
    thread_id: u32,
    join: Option<JoinHandle<()>>,
}

impl Hooks {
    pub fn start(game_pid: u32, sink: Sender<InputEvent>) -> Result<Hooks, String> {
        *SINK.lock().unwrap() = Some(sink);
        *HELD.lock().unwrap() = [false; 256];
        COUNT.store(0, Ordering::Relaxed);
        GAME_PID.store(game_pid, Ordering::Relaxed);

        let (ready_tx, ready_rx) = mpsc::channel::<Result<u32, String>>();
        let join = thread::Builder::new().name("input-hooks".into()).spawn(move || unsafe {
            let hmod = GetModuleHandleW(None).map(|m| HINSTANCE(m.0)).ok();
            let kb = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), hmod, 0);
            let ms = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), hmod, 0);
            let (kb, ms) = match (kb, ms) {
                (Ok(kb), Ok(ms)) => (kb, ms),
                (kb, ms) => {
                    if let Ok(h) = kb { let _ = UnhookWindowsHookEx(h); }
                    if let Ok(h) = ms { let _ = UnhookWindowsHookEx(h); }
                    let _ = ready_tx.send(Err("could not install input hooks".into()));
                    return;
                }
            };
            let _ = ready_tx.send(Ok(GetCurrentThreadId()));
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                DispatchMessageW(&msg);
            }
            let _ = UnhookWindowsHookEx(kb);
            let _ = UnhookWindowsHookEx(ms);
        })
        .map_err(|e| e.to_string())?;
        let thread_id = ready_rx.recv().map_err(|_| "input hook thread died".to_string())??;
        Ok(Hooks { thread_id, join: Some(join) })
    }

    /// Unhook and drop the sink, which ends the session's writer thread.
    pub fn stop(mut self) {
        GAME_PID.store(0, Ordering::Relaxed);
        let _ = unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) };
        if let Some(j) = self.join.take() {
            let _ = j.join();
        }
        *SINK.lock().unwrap() = None;
    }
}
