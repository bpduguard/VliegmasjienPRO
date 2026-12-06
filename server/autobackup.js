// Scheduled automatic backups. Default OFF. When enabled, writes a timestamped
// backup ZIP into a user-chosen directory (ideally external — a USB stick or NAS
// mount — so it survives SD-card death and doesn't add to SD wear) at a chosen
// interval, keeping the newest N and pruning older ones.
//
// Restart-safe: the "last backup" time is derived from the newest ZIP already on
// disk, so restarting the app never triggers an extra backup. A light 10-minute
// timer only *checks* whether one is due — the actual write happens at most once
// per interval.
import fs from 'node:fs';
import path from 'node:path';
import { getConfig } from './config.js';
import { createBackup } from './backup.js';

const NAME_RE = /^vliegmasjien-backup-.*\.zip$/;
const CHECK_MS = 10 * 60 * 1000;
let timer = null;
let lastAttempt = { ts: null, ok: null, error: null, file: null };

function listBackups(dir) {
  try {
    return fs.readdirSync(dir)
      .filter((f) => NAME_RE.test(f))
      .map((f) => { const s = fs.statSync(path.join(dir, f)); return { f, t: s.mtimeMs, size: s.size }; });
  } catch { return []; }
}

function prune(dir, keep) {
  const files = listBackups(dir).sort((a, b) => b.t - a.t);
  for (const { f } of files.slice(Math.max(1, keep))) {
    try { fs.unlinkSync(path.join(dir, f)); } catch { /* ignore */ }
  }
}

function runOnce() {
  const cfg = getConfig().autoBackup || {};
  const dir = (cfg.dir || '').trim();
  try {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(dir, `vliegmasjien-backup-${stamp}.zip`);
    const buf = createBackup();
    fs.writeFileSync(dest, buf);
    prune(dir, cfg.keep || 7);
    lastAttempt = { ts: Date.now(), ok: true, error: null, file: dest };
    console.log('[autobackup] wrote', dest, `(${(buf.length / 1048576).toFixed(1)} MB)`);
  } catch (e) {
    lastAttempt = { ts: Date.now(), ok: false, error: e.message, file: null };
    console.warn('[autobackup] failed:', e.message);
  }
}

function maybeRun() {
  if (getConfig().safeMode) return;
  const cfg = getConfig().autoBackup || {};
  const dir = (cfg.dir || '').trim();
  if (!cfg.enabled || !dir) return;
  const everyMs = Math.max(1, cfg.intervalHours || 24) * 3600000;
  const files = listBackups(dir);
  const lastOnDisk = files.length ? Math.max(...files.map((x) => x.t)) : 0;
  const last = Math.max(lastAttempt.ts || 0, lastOnDisk);
  if (Date.now() - last < everyMs) return;
  runOnce();
}

export function startAutoBackup() {
  if (timer) clearInterval(timer);
  timer = setInterval(maybeRun, CHECK_MS);
  setTimeout(maybeRun, 60000); // first check ~1 min after boot
}

// Read-only status for the Settings "System health" panel.
export function autoBackupStatus() {
  const cfg = getConfig().autoBackup || {};
  const dir = (cfg.dir || '').trim();
  const files = dir ? listBackups(dir) : [];
  const lastTs = files.length ? Math.max(...files.map((x) => x.t)) : null;
  const totalBytes = files.reduce((s, x) => s + x.size, 0);
  return {
    enabled: !!cfg.enabled,
    dir,
    intervalHours: cfg.intervalHours || 24,
    keep: cfg.keep || 7,
    count: files.length,
    lastTs,
    totalBytes,
    lastError: lastAttempt.ok === false ? lastAttempt.error : null
  };
}
