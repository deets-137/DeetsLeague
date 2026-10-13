// The front end's log. DeetsMusic's diag.ts keeps a ring and flushes it to the log file;
// the tracker's panel is small and has nothing worth a ring yet, so this is the same API
// (`log`, `warn`, `error`) writing to the DevTools console only. toast.ts calls it.
// tracker.log (Rust, log.rs) stays the record for everything the recorder does.

export function log(tag: string, data?: unknown): void {
  console.log(`[${tag}]`, data ?? "");
}

export function warn(tag: string, data?: unknown): void {
  console.warn(`[${tag}]`, data ?? "");
}

export function error(tag: string, data?: unknown): void {
  console.error(`[${tag}]`, data ?? "");
}
