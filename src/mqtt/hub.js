import mqtt from 'mqtt';

/** MQTT topic filter matching with + and # wildcards. */
export function topicMatches(filter, topic) {
  if (filter === topic) return true;
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

const decoder = new TextDecoder();
const JSON_START = new Set([0x7b, 0x5b, 0x22, 0x2d, 0x74, 0x66, 0x6e, ...'0123456789'.split('').map((c) => c.charCodeAt(0))]);

/** One received message; text/JSON are decoded lazily and only once. */
export class Message {
  constructor(topic, bytes) {
    this.topic = topic;
    this.bytes = bytes;
    this.time = performance.now();
  }

  get text() {
    if (this._text === undefined) this._text = decoder.decode(this.bytes);
    return this._text;
  }

  /** Parsed JSON, or null if the payload isn't JSON (e.g. a JPEG or raw floats). */
  get json() {
    if (this._json === undefined) {
      this._json = null;
      let i = 0;
      while (i < this.bytes.length && this.bytes[i] <= 0x20) i++;
      if (i < this.bytes.length && JSON_START.has(this.bytes[i])) {
        try {
          this._json = JSON.parse(this.text);
        } catch {
          this._json = null;
        }
      }
    }
    return this._json;
  }
}

/**
 * A single MQTT connection shared by robots and displays.
 * Events: 'state' (detail: {state, error}).
 */
export class MqttHub extends EventTarget {
  constructor() {
    super();
    this.client = null;
    this.subs = new Map(); // filter -> Set(callback)
    this.state = 'disconnected'; // disconnected | connecting | connected | error
    this.error = '';
    this.url = '';
    this.seen = new Map(); // topic -> { count, last, bytes } (only while discovering)
    this.discovering = 0;
    // The broker sends a topic's retained message (Spotter's settings, say) once, when the topic
    // is first subscribed to. Kept here, with the topic's later messages, for whoever subscribes
    // to it after that: a second display on the same topic.
    this.retained = new Map(); // topic -> Message
  }

  setState(state, error = this.error) {
    this.state = state;
    this.error = error;
    this.dispatchEvent(new CustomEvent('state', { detail: { state, error } }));
  }

  connect(url, { username, password } = {}) {
    this.disconnect();
    this.retained.clear(); // maybe another broker
    this.url = url;
    this.auth = { username: username || '', password: password || '' }; // Spotter's video uses the password as its key
    this.error = '';
    this.attempts = 1;
    this.setState('connecting', '');
    let client;
    try {
      client = mqtt.connect(url, {
        clientId: `dot-viewer-${Math.random().toString(16).slice(2, 10)}`,
        protocolVersion: 4,
        clean: true,
        keepalive: 30,
        reconnectPeriod: 2500,
        connectTimeout: 6000,
        username: username || undefined,
        password: password || undefined,
      });
    } catch (err) {
      this.setState('error', err.message);
      return;
    }
    this.client = client;
    client.on('connect', () => {
      if (this.client !== client) return;
      this.attempts = 0;
      this.setState('connected', '');
      for (const f of this.subs.keys()) client.subscribe(f, { qos: 0 });
    });
    client.on('reconnect', () => {
      if (this.client !== client) return;
      this.attempts++;
      this.setState('connecting');
    });
    client.on('close', () => {
      if (this.client === client && this.state === 'connected') this.setState('connecting');
    });
    client.on('error', (err) => {
      if (this.client !== client) return;
      const msg = err.message || String(err);
      // Spotter's refusal for a device the teacher turned away (MQTT 3.1.1: "identifier rejected").
      if (/identifier rejected/i.test(msg)) return this.setState('error', 'the teacher turned this device away from Spotter');
      // A broker that wants a login (Spotter does): say what to do, not just "Not authorized".
      if (/not authori[sz]ed|bad user ?name or password/i.test(msg)) {
        return this.setState('error', this.auth.username ? 'wrong username or password' : 'log in: enter the username and password, then Connect');
      }
      this.setState('error', msg);
    });
    client.on('message', (topic, payload, packet) => this.dispatch(topic, payload, packet?.retain));
  }

  disconnect() {
    const c = this.client;
    this.client = null;
    if (c) c.end(true);
    if (this.state !== 'disconnected') this.setState('disconnected', '');
  }

  get connected() {
    return this.state === 'connected';
  }

  /** Subscribe a callback to a topic filter. Returns an unsubscribe function. */
  subscribe(filter, cb) {
    filter = (filter || '').trim();
    if (!filter) return () => {};
    let set = this.subs.get(filter);
    const late = !!set; // the broker won't send this filter's retained messages again
    if (!set) {
      set = new Set();
      this.subs.set(filter, set);
      if (this.client?.connected) this.client.subscribe(filter, { qos: 0 });
    }
    set.add(cb);
    if (late) {
      const msgs = [...this.retained.values()].filter((m) => topicMatches(filter, m.topic));
      // Soon, not now: the caller may still be setting itself up.
      if (msgs.length)
        setTimeout(() => {
          for (const m of msgs) {
            if (!set.has(cb)) return;
            try {
              cb(m);
            } catch (err) {
              console.error(`MQTT handler for "${filter}" failed:`, err);
            }
          }
        }, 0);
    }
    return () => {
      set.delete(cb);
      if (!set.size && this.subs.get(filter) === set) {
        this.subs.delete(filter);
        if (this.client?.connected) this.client.unsubscribe(filter);
      }
    };
  }

  publish(topic, payload) {
    if (!this.client?.connected) return false;
    this.client.publish(topic, typeof payload === 'string' ? payload : JSON.stringify(payload));
    return true;
  }

  dispatch(topic, payload, retain = false) {
    const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
    const msg = new Message(topic, bytes);
    if (retain || this.retained.has(topic)) {
      if (bytes.length) this.retained.set(topic, msg);
      else this.retained.delete(topic); // an empty retained message clears it
    }
    if (this.discovering) {
      const s = this.seen.get(topic) || { count: 0, last: 0, bytes: 0, times: [] };
      s.count++;
      s.last = msg.time;
      s.bytes = bytes.length;
      s.times.push(msg.time);
      while (s.times.length && msg.time - s.times[0] > 3000) s.times.shift();
      this.seen.set(topic, s);
    }
    for (const [filter, cbs] of this.subs) {
      if (!topicMatches(filter, topic)) continue;
      for (const cb of cbs) {
        try {
          cb(msg);
        } catch (err) {
          console.error(`MQTT handler for "${filter}" failed:`, err);
        }
      }
    }
  }

  /** Watch all topics (subscribes to '#') so they can be listed. Returns a stop function. */
  discover() {
    this.discovering++;
    const off = this.subscribe('#', () => {});
    return () => {
      off();
      this.discovering = Math.max(0, this.discovering - 1);
    };
  }

  topicRate(topic) {
    const s = this.seen.get(topic);
    if (!s || s.times.length < 2) return 0;
    const span = (performance.now() - s.times[0]) / 1000;
    return span > 0 ? s.times.length / span : 0;
  }
}

/** Track message rate for one subscriber (robots, displays). */
export class RateMeter {
  constructor() {
    this.times = [];
    this.last = 0;
    this.count = 0;
  }

  tick(t = performance.now()) {
    this.times.push(t);
    this.last = t;
    this.count++;
    while (this.times.length && t - this.times[0] > 3000) this.times.shift();
  }

  get hz() {
    const now = performance.now();
    while (this.times.length && now - this.times[0] > 3000) this.times.shift();
    if (this.times.length < 2) return 0;
    return (this.times.length - 1) / ((this.times[this.times.length - 1] - this.times[0]) / 1000 || 1);
  }

  /** ms since the last message (Infinity if none). */
  get age() {
    return this.last ? performance.now() - this.last : Infinity;
  }
}
