// Resource self-monitor: warn (log + notification) when free disk on the data
// volume runs low or the process memory climbs unusually high, so you get a
// heads-up *before* the host runs into trouble instead of discovering it after a
// freeze. Fires only on the healthy→bad transition (with hysteresis), so it never
// spams; notifications also go through notify()'s own cooldown/quiet-hours.
import fs from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { getConfig, DATA_DIR } from './config.js';
import { notify } from './notify.js';

let diskLow = false, memHigh = false, lagHigh = false, timer = null;

// Event-loop delay monitor. node:sqlite is synchronous, so a slow query blocks
// the whole loop — which stalls the live map (SSE) and all HTTP requests. This
// measures exactly how long the loop is blocked so we can prove/catch it.
const loopDelay = monitorEventLoopDelay({ resolution: 20 });
loopDelay.enable();
export function loopLagMs() {
  return {
    meanMs: +(loopDelay.mean / 1e6).toFixed(1),
    p99Ms: +(loopDelay.percentile(99) / 1e6).toFixed(1),
    maxMs: +(loopDelay.max / 1e6).toFixed(1)
  };
}

// Exported pure-ish check for testing / manual use. `nowRss` lets tests inject.
export async function checkResources(nowRss = process.memoryUsage().rss) {
  const cfg = getConfig().resourceAlerts || {};
  if (cfg.enabled === false) return { diskLow, memHigh };
  const diskMinMB = Number(cfg.diskMinMB) || 500;
  const memMaxMB = Number(cfg.memMaxMB) || 700;

  // --- disk ---
  try {
    const st = await fs.promises.statfs(DATA_DIR);
    const freeMB = (st.bavail * st.bsize) / 1048576;
    if (freeMB < diskMinMB && !diskLow) {
      diskLow = true;
      console.warn(`[resmon] low disk: ${Math.round(freeMB)} MB free on the data volume`);
      notify({
        key: 'resmon:disk', kind: 'resource', title: '⚠️ Weinig schijfruimte',
        message: `Nog ${Math.round(freeMB)} MB vrij op de dataschijf. Ruim op of controleer de SD-kaart voordat de app vastloopt.`
      }).catch(() => {});
    } else if (freeMB >= diskMinMB * 1.3 && diskLow) {
      diskLow = false; // recovered (hysteresis avoids flapping around the threshold)
    }
  } catch { /* statfs unsupported on this platform — skip disk check */ }

  // --- memory ---
  const rssMB = nowRss / 1048576;
  if (rssMB > memMaxMB && !memHigh) {
    memHigh = true;
    console.warn(`[resmon] high memory: RSS ${Math.round(rssMB)} MB`);
    notify({
      key: 'resmon:mem', kind: 'resource', title: '⚠️ Hoog geheugengebruik',
      message: `De app gebruikt nu ${Math.round(rssMB)} MB RAM (drempel ${memMaxMB} MB).`
    }).catch(() => {});
  } else if (rssMB < memMaxMB * 0.8 && memHigh) {
    memHigh = false;
  }

  // --- event-loop lag (the thing that freezes the live map) ---
  const lagMaxMs = Number(cfg.lagMaxMs) || 1500;
  const maxMs = loopDelay.max / 1e6;
  if (maxMs > lagMaxMs && !lagHigh) {
    lagHigh = true;
    console.warn(`[resmon] event-loop blocked up to ${Math.round(maxMs)} ms (mean ${(loopDelay.mean / 1e6).toFixed(0)} ms) — a slow DB/SD stalls the live map and requests`);
    notify({
      key: 'resmon:lag', kind: 'resource', title: '⚠️ App hapert (event-loop geblokkeerd)',
      message: `De event-loop werd tot ${Math.round(maxMs)} ms geblokkeerd. Meestal een trage/grote database of SD-kaart; de live kaart en opzoekingen stokken dan. Check System health (DB-grootte) en overweeg kortere replay-retentie of een snellere kaart.`
    }).catch(() => {});
  } else if (maxMs < lagMaxMs * 0.5 && lagHigh) {
    lagHigh = false;
  }
  loopDelay.reset(); // measure per interval

  return { diskLow, memHigh, lagHigh };
}

export function startResourceMonitor() {
  setTimeout(() => checkResources().catch(() => {}), 60000);
  timer = setInterval(() => checkResources().catch(() => {}), 10 * 60000); // every 10 min
}

// test hook
export function _resetResmon() { diskLow = false; memHigh = false; if (timer) { clearInterval(timer); timer = null; } }
