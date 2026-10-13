//! The log file: `%APPDATA%\com.deetsleague.tracker\tracker.log`. One line
//! for every arm / fire / off of anything that acts on its own (a session
//! starting or stopping without a click, the startup key) and every error.
//! A complaint about the tracker is read here, never guessed.
//!
//! No key presses and no audio ever reach this file. At 1 MB it rolls to
//! `tracker.log.1` (one generation kept).

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::{Mutex, OnceLock},
};

const MAX_BYTES: u64 = 1024 * 1024;

static PATH: OnceLock<PathBuf> = OnceLock::new();
static LOCK: Mutex<()> = Mutex::new(());

pub fn init(dir: PathBuf) {
    let _ = PATH.set(dir.join("tracker.log"));
}

pub fn log(line: &str) {
    eprintln!("{line}");
    let Some(path) = PATH.get() else { return };
    let _guard = LOCK.lock().unwrap();
    if fs::metadata(path).map(|m| m.len() > MAX_BYTES).unwrap_or(false) {
        let _ = fs::rename(path, path.with_extension("log.1"));
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{} {line}", crate::clock::local_stamp());
    }
}
