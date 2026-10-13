//! One clock for everything. Input events stamp the performance counter in the
//! hook callback; WASAPI stamps every audio packet with the same counter (its
//! `qpcPosition`, already in 100 ns units). Both are stored as 100 ns ticks,
//! so the analyzer lines a key press up against the audio with a subtraction.

use std::sync::OnceLock;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};

static FREQ: OnceLock<i64> = OnceLock::new();

/// Now, as performance-counter time in 100 ns ticks — the unit WASAPI uses.
pub fn now_100ns() -> u64 {
    let freq = *FREQ.get_or_init(|| {
        let mut f = 0i64;
        let _ = unsafe { QueryPerformanceFrequency(&mut f) };
        f.max(1)
    });
    let mut c = 0i64;
    let _ = unsafe { QueryPerformanceCounter(&mut c) };
    ((c as i128 * 10_000_000) / freq as i128) as u64
}

/// Wall-clock milliseconds, for the session's human-readable bookends only.
pub fn unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Local time as `2026-10-13_19-04-12`, for session folder names.
pub fn local_stamp() -> String {
    let t = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
    format!(
        "{:04}-{:02}-{:02}_{:02}-{:02}-{:02}",
        t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond
    )
}
