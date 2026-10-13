//! One session = one game process, start to exit. A folder per session:
//!
//!   sessions/2026-10-13_19-04-12/
//!     audio.wav     League's audio only, 48 kHz 16-bit stereo, on the clock
//!     input.jsonl   one InputEvent per line (input.rs)
//!     session.json  written at the end; the analyzer's entry point
//!
//! The format is tracker/docs/architecture/SESSION-FORMAT.md. A change here is
//! a format change: bump `version` and update that doc in the same commit.

use crate::{
    audio::{self, AudioInfo},
    clock,
    input::{self, Hooks, InputEvent},
    league, safe_file,
};
use serde::Serialize;
use std::{
    fs::{self, File},
    io::{BufWriter, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread::{self, JoinHandle},
};

#[derive(Serialize, Clone, Debug)]
pub struct SessionMeta {
    pub version: u32,
    pub dir: String,
    pub game_exe: &'static str,
    pub pid: u32,
    pub started_unix_ms: u64,
    pub ended_unix_ms: u64,
    pub started_100ns: u64,
    pub ended_100ns: u64,
    /// "qpc_100ns": every `t` in input.jsonl and audio's first_sample_100ns.
    pub clock: &'static str,
    pub audio: AudioInfo,
    pub input: InputInfo,
    pub label_keys: [(&'static str, &'static str); 3],
}

#[derive(Serialize, Clone, Debug)]
pub struct InputInfo {
    pub file: &'static str,
    pub events: u64,
}

pub struct Recording {
    pub dir: PathBuf,
    pub pid: u32,
    pub started_unix_ms: u64,
    started_100ns: u64,
    stop: Arc<AtomicBool>,
    hooks: Hooks,
    audio: JoinHandle<Result<AudioInfo, String>>,
    writer: JoinHandle<u64>,
}

impl Recording {
    pub fn start(root: &Path, pid: u32) -> Result<Recording, String> {
        let dir = root.join(clock::local_stamp());
        fs::create_dir_all(&dir).map_err(|e| format!("create {}: {e}", dir.display()))?;

        let (tx, rx) = mpsc::channel::<InputEvent>();
        let file = File::create(dir.join("input.jsonl")).map_err(|e| e.to_string())?;
        // Ends when the hooks drop the sender (Hooks::stop).
        let writer = thread::Builder::new().name("session-input-writer".into()).spawn(move || {
            let mut out = BufWriter::new(file);
            let mut n = 0u64;
            for ev in rx {
                if serde_json::to_writer(&mut out, &ev).is_ok() && out.write_all(b"\n").is_ok() {
                    n += 1;
                }
            }
            let _ = out.flush();
            n
        })
        .map_err(|e| e.to_string())?;

        let stop = Arc::new(AtomicBool::new(false));
        let audio = {
            let (stop, path) = (stop.clone(), dir.join("audio.wav"));
            thread::Builder::new()
                .name("session-audio".into())
                .spawn(move || audio::record(pid, &path, stop))
                .map_err(|e| e.to_string())?
        };
        let started_100ns = clock::now_100ns();
        let hooks = match Hooks::start(pid, tx) {
            Ok(h) => h,
            Err(e) => {
                stop.store(true, Ordering::Relaxed);
                let _ = audio.join();
                return Err(e);
            }
        };
        Ok(Recording { dir, pid, started_unix_ms: clock::unix_ms(), started_100ns, stop, hooks, audio, writer })
    }

    pub fn stop(self) -> Result<SessionMeta, String> {
        self.hooks.stop();
        let events = self.writer.join().unwrap_or(0);
        self.stop.store(true, Ordering::Relaxed);
        let audio = self
            .audio
            .join()
            .map_err(|_| "audio thread panicked".to_string())?
            .unwrap_or_else(|e| AudioInfo { error: Some(e), ..Default::default() });
        let meta = SessionMeta {
            version: 1,
            dir: self.dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            game_exe: league::GAME_EXE,
            pid: self.pid,
            started_unix_ms: self.started_unix_ms,
            ended_unix_ms: clock::unix_ms(),
            started_100ns: self.started_100ns,
            ended_100ns: clock::now_100ns(),
            clock: "qpc_100ns",
            audio,
            input: InputInfo { file: "input.jsonl", events },
            label_keys: [("Numpad1", "hit"), ("Numpad2", "miss"), ("Numpad0", "skip")],
        };
        let json = serde_json::to_vec_pretty(&meta).map_err(|e| e.to_string())?;
        // session.json is the analyzer's "this session closed cleanly" mark,
        // so a torn one must be impossible.
        safe_file::write_atomic(&self.dir.join("session.json"), &json).map_err(|e| e.to_string())?;
        Ok(meta)
    }

    pub fn events(&self) -> u64 {
        input::COUNT.load(Ordering::Relaxed)
    }
}
