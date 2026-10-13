//! Files we cannot lose half of (settings.json, session.json). DeetsMusic's
//! `safe_file`: write beside, flush to disk, rename over, so a crash or a
//! power cut leaves the old file or the new one, never a torn one.

use std::{
    fs::{self, File},
    io::{self, Write},
    path::Path,
};

pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let tmp = path.with_extension("tmp");
    {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    // std's rename replaces an existing file on Windows (MOVEFILE_REPLACE_EXISTING).
    fs::rename(&tmp, path)
}
