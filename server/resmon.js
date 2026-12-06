// Resource self-monitor: warn (log + notification) when free disk on the data
// volume runs low or the process memory climbs unusually high, so you get a
// heads-up *before* the host runs into trouble instead of discovering it after a
// freeze. Fires only on the healthy→bad transition (with hysteresis), so it never
// spams; notifications also go through notify()'s own cooldown/quiet-hours.
import fs from 'node:fs';
import { getConfig, DATA_DIR } from './config.js';
import { notify } from './notify.js';

let diskLow = false, memHigh = false, timer = null;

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
  return { diskLow, memHigh };
}

export function startResourceMonitor() {
  setTimeout(() => checkResources().catch(() => {}), 60000);
  timer = setInterval(() => checkResources().catch(() => {}), 10 * 60000); // every 10 min
}

// test hook
export function _resetResmon() { diskLow = false; memHigh = false; if (timer) { clearInterval(timer); timer = null; } }
