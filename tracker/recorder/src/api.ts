// The Rust boundary. Types mirror src-tauri/src/lib.rs (Status, Live) and
// session.rs (SessionMeta) one-to-one.
import { invoke } from "@tauri-apps/api/core";

export interface AudioInfo {
  file: string;
  sample_rate: number;
  channels: number;
  bits: number;
  first_sample_100ns: number | null;
  frames: number;
  gap_frames: number;
  error?: string;
}

export interface SessionMeta {
  version: number;
  dir: string;
  pid: number;
  started_unix_ms: number;
  ended_unix_ms: number;
  audio: AudioInfo;
  input: { file: string; events: number };
}

export interface Live {
  dir: string;
  pid: number;
  started_unix_ms: number;
  events: number;
}

export interface Status {
  armed: boolean;
  game_pid: number | null;
  recording: Live | null;
  last: SessionMeta | null;
  error: string | null;
  sessions_dir: string;
}

export const status = () => invoke<Status>("status");
export const setArmed = (on: boolean) => invoke<boolean>("set_armed", { on });
export const recordNow = () => invoke<void>("record_now");
export const stopNow = () => invoke<void>("stop_now");
export const openSessions = () => invoke<void>("open_sessions");
export const autostartGet = () => invoke<boolean>("autostart_get");
export const autostartSet = (on: boolean) => invoke<boolean>("autostart_set", { on });
export const panelHide = () => invoke<void>("panel_hide");
export const appQuit = () => invoke<void>("app_quit");
