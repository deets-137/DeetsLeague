//! Per-process loopback: League's own audio and nothing else — no Discord, no
//! music. Uses the `VAD\Process_Loopback` virtual device (Windows 10 2004+ /
//! Windows 11). Like the input hooks, it never touches the game process: the
//! audio engine hands us a copy of what that process plays.
//!
//! The file is kept ON THE CLOCK. Loopback delivers nothing while the game is
//! silent, so each packet's `qpcPosition` says where it belongs and any gap is
//! filled with zeros. Sample `n` of audio.wav is therefore at
//! `first_sample_100ns + n * 10^7 / 48000`, the same timeline as input.jsonl.

use serde::Serialize;
use std::{
    fs::File,
    io::{self, BufWriter, Seek, SeekFrom, Write},
    mem::ManuallyDrop,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::Duration,
};
use windows::{
    core::{implement, Interface, Ref, HRESULT},
    Win32::{
        Foundation::CloseHandle,
        Media::Audio::{
            ActivateAudioInterfaceAsync, IActivateAudioInterfaceAsyncOperation, IActivateAudioInterfaceCompletionHandler,
            IActivateAudioInterfaceCompletionHandler_Impl, IAudioCaptureClient, IAudioClient, AUDCLNT_BUFFERFLAGS_SILENT,
            AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
            AUDCLNT_STREAMFLAGS_LOOPBACK, AUDIOCLIENT_ACTIVATION_PARAMS, AUDIOCLIENT_ACTIVATION_PARAMS_0,
            AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK, AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS,
            PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE, VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, WAVEFORMATEX,
            WAVE_FORMAT_PCM,
        },
        System::{
            Com::{
                CoInitializeEx, CoUninitialize, StructuredStorage::{PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0},
                BLOB, COINIT_MULTITHREADED,
            },
            Threading::{CreateEventW, WaitForSingleObject},
            Variant::VT_BLOB,
        },
    },
};

pub const SAMPLE_RATE: u32 = 48_000;
pub const CHANNELS: u16 = 2;
pub const BITS: u16 = 16;
const BLOCK: usize = (CHANNELS as usize) * (BITS as usize / 8);

#[derive(Serialize, Clone, Debug, Default)]
pub struct AudioInfo {
    pub file: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub bits: u16,
    /// Clock time of sample 0, 100 ns ticks. None = the game never made a sound.
    pub first_sample_100ns: Option<u64>,
    pub frames: u64,
    /// Silence inserted to keep the file on the clock (frames).
    pub gap_frames: u64,
    /// Why capture ended early, if it did. The file is still valid up to there.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[implement(IActivateAudioInterfaceCompletionHandler)]
struct Activated(Mutex<Option<mpsc::Sender<()>>>);

impl IActivateAudioInterfaceCompletionHandler_Impl for Activated_Impl {
    fn ActivateCompleted(&self, _op: Ref<'_, IActivateAudioInterfaceAsyncOperation>) -> windows::core::Result<()> {
        if let Some(tx) = self.0.lock().unwrap().take() {
            let _ = tx.send(());
        }
        Ok(())
    }
}

fn activate(pid: u32) -> Result<IAudioClient, String> {
    let mut params = AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
            ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                TargetProcessId: pid,
                ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            },
        },
    };
    let prop = PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_BLOB,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 {
                    blob: BLOB {
                        cbSize: std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32,
                        pBlobData: &mut params as *mut _ as *mut u8,
                    },
                },
            }),
        },
    };
    let (tx, rx) = mpsc::channel();
    let handler: IActivateAudioInterfaceCompletionHandler = Activated(Mutex::new(Some(tx))).into();
    let op = unsafe {
        ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, &IAudioClient::IID, Some(&prop as *const _), &handler)
    }
    .map_err(|e| format!("process loopback unavailable (needs Windows 10 2004+): {e}"))?;
    rx.recv_timeout(Duration::from_secs(5))
        .map_err(|_| "audio activation timed out".to_string())?;
    let mut hr = HRESULT(0);
    let mut unk = None;
    unsafe { op.GetActivateResult(&mut hr, &mut unk) }.map_err(|e| format!("activation result: {e}"))?;
    hr.ok().map_err(|e| format!("activation failed: {e}"))?;
    unk.ok_or("activation returned no interface")?
        .cast::<IAudioClient>()
        .map_err(|e| format!("not an IAudioClient: {e}"))
}

/// 16-bit PCM WAV with the two size fields patched on `finish`.
struct Wav {
    out: BufWriter<File>,
    frames: u64,
}

impl Wav {
    fn create(path: &Path) -> io::Result<Wav> {
        let mut out = BufWriter::new(File::create(path)?);
        let byte_rate = SAMPLE_RATE * BLOCK as u32;
        out.write_all(b"RIFF\0\0\0\0WAVEfmt ")?;
        out.write_all(&16u32.to_le_bytes())?;
        out.write_all(&1u16.to_le_bytes())?; // PCM
        out.write_all(&CHANNELS.to_le_bytes())?;
        out.write_all(&SAMPLE_RATE.to_le_bytes())?;
        out.write_all(&byte_rate.to_le_bytes())?;
        out.write_all(&(BLOCK as u16).to_le_bytes())?;
        out.write_all(&BITS.to_le_bytes())?;
        out.write_all(b"data\0\0\0\0")?;
        Ok(Wav { out, frames: 0 })
    }

    fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.frames += (bytes.len() / BLOCK) as u64;
        self.out.write_all(bytes)
    }

    fn silence(&mut self, frames: u64) -> io::Result<()> {
        const CHUNK: [u8; 4096] = [0; 4096];
        let mut left = frames as usize * BLOCK;
        while left > 0 {
            let n = left.min(CHUNK.len());
            self.out.write_all(&CHUNK[..n])?;
            left -= n;
        }
        self.frames += frames;
        Ok(())
    }

    fn finish(mut self) -> io::Result<u64> {
        let data = self.frames * BLOCK as u64;
        self.out.seek(SeekFrom::Start(4))?;
        self.out.write_all(&((36 + data) as u32).to_le_bytes())?;
        self.out.seek(SeekFrom::Start(40))?;
        self.out.write_all(&(data as u32).to_le_bytes())?;
        self.out.flush()?;
        Ok(self.frames)
    }
}

/// Record `pid`'s audio into `path` until `stop` is set. Blocks; run it on its own thread.
pub fn record(pid: u32, path: &Path, stop: Arc<AtomicBool>) -> Result<AudioInfo, String> {
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
        .ok()
        .map_err(|e| format!("COM init: {e}"))?;
    let result = capture(pid, path, &stop);
    unsafe { CoUninitialize() };
    result
}

fn capture(pid: u32, path: &Path, stop: &AtomicBool) -> Result<AudioInfo, String> {
    let client = activate(pid)?;
    // Process loopback has no mix format to ask for (GetMixFormat is not
    // supported on it); AUTOCONVERTPCM makes the engine deliver this one.
    let fmt = WAVEFORMATEX {
        wFormatTag: WAVE_FORMAT_PCM as u16,
        nChannels: CHANNELS,
        nSamplesPerSec: SAMPLE_RATE,
        nAvgBytesPerSec: SAMPLE_RATE * BLOCK as u32,
        nBlockAlign: BLOCK as u16,
        wBitsPerSample: BITS,
        cbSize: 0,
    };
    let flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM;
    unsafe { client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2_000_000, 0, &fmt, None) }
        .map_err(|e| format!("audio init: {e}"))?;
    let event = unsafe { CreateEventW(None, false, false, None) }.map_err(|e| e.to_string())?;
    let result = (|| {
        unsafe { client.SetEventHandle(event) }.map_err(|e| e.to_string())?;
        let cap: IAudioCaptureClient = unsafe { client.GetService() }.map_err(|e| e.to_string())?;
        let mut wav = Wav::create(path).map_err(|e| e.to_string())?;
        let mut info = AudioInfo {
            file: "audio.wav".into(),
            sample_rate: SAMPLE_RATE,
            channels: CHANNELS,
            bits: BITS,
            ..Default::default()
        };
        // Fill a gap only past 10 ms of drift: smaller differences are
        // packet jitter, and stuffing those would smear the timeline.
        let slack = (SAMPLE_RATE / 100) as u64;

        // Drain whatever packets are ready. An error here (the game exiting
        // mid-read invalidates the stream) ends the capture but still closes
        // out a valid file below.
        let drain =|wav: &mut Wav, info: &mut AudioInfo| -> Result<(), String> {
            loop {
                let next = unsafe { cap.GetNextPacketSize() }.map_err(|e| e.to_string())?;
                if next == 0 {
                    return Ok(());
                }
                let (mut data, mut frames, mut bflags, mut qpc) = (std::ptr::null_mut(), 0u32, 0u32, 0u64);
                unsafe { cap.GetBuffer(&mut data, &mut frames, &mut bflags, None, Some(&mut qpc)) }
                    .map_err(|e| e.to_string())?;
                let first = *info.first_sample_100ns.get_or_insert(qpc);
                let due = (qpc.saturating_sub(first) as u128 * SAMPLE_RATE as u128 / 10_000_000) as u64;
                if due > wav.frames + slack {
                    let gap = due - wav.frames;
                    wav.silence(gap).map_err(|e| e.to_string())?;
                    info.gap_frames += gap;
                }
                if bflags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() {
                    wav.silence(frames as u64).map_err(|e| e.to_string())?;
                } else {
                    let bytes = unsafe { std::slice::from_raw_parts(data, frames as usize * BLOCK) };
                    wav.write(bytes).map_err(|e| e.to_string())?;
                }
                unsafe { cap.ReleaseBuffer(frames) }.map_err(|e| e.to_string())?;
            }
        };

        unsafe { client.Start() }.map_err(|e| e.to_string())?;
        while !stop.load(Ordering::Relaxed) {
            unsafe { WaitForSingleObject(event, 100) };
            if let Err(e) = drain(&mut wav, &mut info) {
                info.error = Some(e);
                break;
            }
        }
        let _ = unsafe { client.Stop() };
        info.frames = wav.finish().map_err(|e| e.to_string())?;
        Ok(info)
    })();
    let _ = unsafe { CloseHandle(event) };
    result
}
