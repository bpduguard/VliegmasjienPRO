// Self-monitoring: notify when the ADS-B feed stops delivering data, and again
// when it recovers. Deliberately decoupled from the tracker's poll loop — it
// only *reads* trackerStatus() on a timer, so it can't affect polling.
//
// It never false-alarms: it only alerts on a transition away from a state it has
// already seen working (lastPollOk set), so a fresh install or an unconfigured
// source stays silent.
import { getConfig } from './config.js';
import { trackerStatus } from './tracker.js';
import { notify } from './notify.js';

// Pure decision function (exported for tests). Given the last-good timestamp,
// the current time, the staleness threshold and the previous online state,
// returns the new state and which transition event (if any) to announce.
//   prevOnline: null (unknown) | true | false
//   returns { online, event: null | 'down' | 'up' }
export function evaluateFeed(lastPollOk, now, thresholdMs, prevOnline) {
  if (!lastPollOk) return { online: prevOnline, event: null }; // never been online — stay silent
  const isOffline = (now - lastPollOk) > thresholdMs;
  if (prevOnline === null) return { online: !isOffline, event: null }; // establish baseline silently
  if (isOffline && prevOnline) return { online: false, event: 'down' };
  if (!isOffline && !prevOnline) return { online: true, event: 'up' };
  return { online: prevOnline, event: null };
}

let online = null; // null = baseline not yet established
let timer = null;

async function check() {
  const cfg = getConfig();
  if (cfg.safeMode) return { online: null, event: null };
  if (cfg.notifyFeedDown === false) { online = null; return; } // off → reset baseline
  const thresholdMs = Math.max(1, cfg.feedDownMinutes || 3) * 60000;
  const st = trackerStatus();
  const { online: next, event } = evaluateFeed(st.lastPollOk, Date.now(), thresholdMs, online);
  online = next;
  if (event === 'down') {
    const mins = st.lastPollOk ? Math.round((Date.now() - st.lastPollOk) / 60000) : 0;
    await notify({
      kind: 'system',
      title: '📡 Receiver offline',
      message: `No ADS-B data for ~${mins} min — the receiver or feed may be down.`
    }).catch(() => {});
  } else if (event === 'up') {
    await notify({
      kind: 'system',
      title: '📡 Receiver back online',
      message: 'ADS-B data is flowing again.'
    }).catch(() => {});
  }
}

export function startFeedMonitor() {
  if (timer) clearInterval(timer);
  timer = setInterval(() => { check().catch(() => {}); }, 30000);
}
