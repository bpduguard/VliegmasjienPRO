// MQTT notification channel. Publishes each alert's JSON to a broker topic so
// Home Assistant (MQTT sensor), Node-RED, etc. can consume it. Unlike the
// fire-and-forget HTTP channels this keeps a long-lived connection, so it is
// handled carefully: it connects ONLY when enabled, auto-reconnects, never
// blocks the event loop (publishes are callback-based and not awaited), and
// every event is guarded so a broker problem can never crash the app.
import mqtt from 'mqtt';
import { getConfig } from './config.js';

let client = null;
let connected = false;
let lastError = null;
let lastPublishTs = null;

function teardown() {
  if (client) {
    try { client.removeAllListeners(); client.end(true); } catch { /* ignore */ }
  }
  client = null;
  connected = false;
}

// (Re)connect from the current config. Safe to call on boot and whenever the
// MQTT settings change.
export function applyMqttConfig() {
  teardown();
  const cfg = getConfig().mqtt || {};
  if (!cfg.enabled || !cfg.url) { lastError = null; return; }
  lastError = null;
  try {
    client = mqtt.connect(cfg.url, {
      username: cfg.username || undefined,
      password: cfg.password || undefined,
      reconnectPeriod: 5000,
      connectTimeout: 10000,
      clientId: 'vliegmasjienpro_' + Math.random().toString(16).slice(2, 10)
    });
    client.on('connect', () => { connected = true; lastError = null; console.log('[mqtt] connected to', cfg.url); publishDiscovery(); });
    client.on('reconnect', () => { connected = false; });
    client.on('close', () => { connected = false; });
    client.on('offline', () => { connected = false; });
    client.on('error', (e) => { connected = false; lastError = e.message; console.warn('[mqtt] error:', e.message); });
  } catch (e) {
    lastError = e.message;
    console.warn('[mqtt] connect failed:', e.message);
  }
}

export function startMqtt() { applyMqttConfig(); }

// Home Assistant MQTT discovery: publish (retained) a sensor config so HA
// auto-creates the entity, or clear it when HA discovery is off. Best-effort.
const HA_CONFIG_TOPIC = 'homeassistant/sensor/vliegmasjienpro/last_alert/config';
function publishDiscovery() {
  const cfg = getConfig().mqtt || {};
  if (!client || !connected) return;
  try {
    if (cfg.homeassistant && cfg.topic) {
      const disc = {
        name: 'VliegmasjienPRO alert',
        unique_id: 'vliegmasjienpro_last_alert',
        state_topic: cfg.topic,
        value_template: '{{ value_json.title }}',
        json_attributes_topic: cfg.topic,
        icon: 'mdi:airplane-alert',
        device: {
          identifiers: ['vliegmasjienpro'],
          name: 'VliegmasjienPRO',
          manufacturer: 'VliegmasjienPRO',
          model: 'ADS-B tracker'
        }
      };
      client.publish(HA_CONFIG_TOPIC, JSON.stringify(disc), { retain: true, qos: 0 });
      console.log('[mqtt] published Home Assistant discovery config');
    } else {
      // Remove any previously-published entity so toggling HA off cleans up.
      client.publish(HA_CONFIG_TOPIC, '', { retain: true, qos: 0 });
    }
  } catch (e) { console.warn('[mqtt] discovery publish failed:', e.message); }
}

// Fire-and-forget publish. No-op unless connected (so a down broker never
// queues unboundedly or blocks — the alert is still logged and sent on the
// other channels).
export function publishMqtt(payload) {
  const cfg = getConfig().mqtt || {};
  if (!client || !connected || !cfg.topic) return;
  try {
    client.publish(
      cfg.topic,
      JSON.stringify(payload),
      { qos: Math.min(2, Math.max(0, parseInt(cfg.qos, 10) || 0)), retain: !!cfg.retain },
      (err) => { if (err) console.warn('[mqtt] publish error:', err.message); else lastPublishTs = Date.now(); }
    );
  } catch (e) { console.warn('[mqtt] publish failed:', e.message); }
}

export function mqttStatus() {
  const cfg = getConfig().mqtt || {};
  return {
    enabled: !!cfg.enabled,
    connected,
    url: cfg.url || '',
    topic: cfg.topic || '',
    error: lastError,
    lastPublishTs
  };
}
