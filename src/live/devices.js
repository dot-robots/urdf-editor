// Spotter asks the teacher before a new device joins its MQTT broker or watches its video (its gate:
// spotter_gate.py in dot-robots/spotter). Logged in to Spotter as teacher, the viewer gets the list
// on spotter/devices (students can't read it): a dialog asks about each device that's waiting, and
// Devices… in the MQTT menu lists the devices already answered about (forget one and it's asked
// about again) and turns asking off and on.
import { esc } from '../app/dom.js';

const TOPIC = 'spotter/devices';

export class SpotterDevices {
  /** row: the Devices line in the MQTT menu, with its button; badge: the count on the MQTT button. */
  constructor({ hub, toast, row, button, text, badge }) {
    Object.assign(this, { hub, toast, row, button, text, badge });
    this.list = null; // Spotter's last list: { mode, time, devices: [{ id, state, ip, host, client, via, first, last }] }
    this.later = new Set(); // waiting devices the teacher put off: the dialog doesn't open by itself for them again
    this.auto = false; // the dialog opened by itself (closes by itself once nobody's waiting)
    this.dlg = this.build();
    hub.subscribe(TOPIC, (m) => this.onList(m.json));
    hub.addEventListener('state', () => {
      if (hub.state === 'connected') return;
      this.list = null; // another broker, maybe: wait for its list
      this.update();
    });
    button.addEventListener('click', () => {
      button.closest('.menu')?.classList.remove('open'); // the MQTT menu: out of the way
      this.open(false);
    });
  }

  get waiting() {
    return (this.list?.devices || []).filter((d) => d.state === 'waiting');
  }

  onList(json) {
    if (!json || !Array.isArray(json.devices)) return;
    this.list = json;
    const ids = new Set(this.waiting.map((d) => d.id));
    for (const id of this.later) if (!ids.has(id)) this.later.delete(id); // answered (elsewhere, maybe) or gone
    if (this.waiting.some((d) => !this.later.has(d.id)) && !this.dlg.open) this.open(true);
    this.update();
  }

  open(auto) {
    this.auto = auto;
    this.showKnown = false; // the answered devices: folded away while some are waiting, unless opened
    this.render();
    if (!this.dlg.open) this.dlg.showModal();
  }

  /** Close; devices still waiting are put off until another one asks. */
  putOff() {
    for (const d of this.waiting) this.later.add(d.id);
    this.dlg.close();
    this.update();
  }

  send(answer) {
    if (!this.hub.publish(`${TOPIC}/set`, answer)) this.toast('Not connected to Spotter', true);
  }

  update() {
    const n = this.waiting.length;
    this.row.hidden = !this.list;
    this.badge.hidden = !n;
    this.badge.textContent = n;
    this.badge.title = `${n} device${n === 1 ? '' : 's'} waiting to join Spotter`;
    if (this.list) {
      this.text.textContent = n
        ? `${n} device${n === 1 ? ' is' : 's are'} waiting to join Spotter.`
        : this.list.mode === 'open'
          ? 'Spotter lets any device in with the class password.'
          : 'Spotter asks you before a new device joins.';
    }
    if (!this.dlg.open) return;
    if (!this.list || (this.auto && !n)) this.dlg.close();
    else this.render();
  }

  build() {
    const dlg = document.createElement('dialog');
    dlg.className = 'picker dev-dialog';
    dlg.innerHTML = `
      <div class="cal-head"><h3 class="dev-title"></h3><div class="spacer"></div>
        <button class="icon-btn dev-x" type="button" title="Close" aria-label="Close">✕</button></div>
      <div class="dev-body"></div>`;
    dlg.querySelector('.dev-x').addEventListener('click', () => this.putOff());
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault(); // Esc: the same as Later
      this.putOff();
    });
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      const { act, id } = b.dataset;
      if (act === 'later') return this.putOff();
      if (act === 'all') return this.send({ accept: 'all' });
      for (const x of dlg.querySelectorAll(`button[data-id="${CSS.escape(id)}"]`)) x.disabled = true; // until Spotter's list says it's done
      this.send({ [act]: [id] });
    });
    dlg.addEventListener('toggle', (e) => e.target.matches?.('.dev-known') && this.waiting.length && (this.showKnown = e.target.open), true);
    dlg.addEventListener('change', (e) => {
      if (e.target.matches('.dev-ask')) this.send({ mode: e.target.checked ? 'ask' : 'open' });
    });
    document.body.appendChild(dlg);
    return dlg;
  }

  render() {
    const list = this.list || { devices: [] };
    const waiting = this.waiting;
    const known = list.devices.filter((d) => d.state !== 'waiting');
    const n = waiting.length;
    this.dlg.querySelector('.dev-title').textContent = n === 1 ? 'A device wants to join Spotter' : n ? `${n} devices want to join Spotter` : 'Devices on Spotter';
    const row = (d, buttons) => `
      <div class="dev-row">
        <div class="dev-what"><b>${esc(name(d))}</b><small>${esc(details(d, list.time))}</small></div>
        ${buttons}
      </div>`;
    let html = '';
    if (n) {
      html += `<p>Someone is logging in with the class password from a device Spotter hasn't seen. Let it in, and it's remembered.</p>
        <div class="dev-list">${waiting
          .map((d) =>
            row(d, `<button class="btn small" type="button" data-act="reject" data-id="${esc(d.id)}">Turn away</button>
              <button class="btn btn-primary small" type="button" data-act="accept" data-id="${esc(d.id)}">Let in</button>`),
          )
          .join('')}</div>
        <div class="picker-actions">
          <button class="btn small" type="button" data-act="later">Later</button>
          ${n > 1 ? `<button class="btn btn-primary small" type="button" data-act="all">Let all ${n} in</button>` : ''}
        </div>`;
    } else if (!known.length) {
      html += `<p>No device has asked yet. The first time a robot or laptop logs in with the class password, Spotter asks you here.</p>`;
    }
    if (known.length || !n) {
      html += `<details class="dev-known" ${n && !this.showKnown ? '' : 'open'}><summary>Answered (${known.length})</summary>
        <div class="dev-list">${known
          .map((d) =>
            row(d, `<span class="badge ${d.state === 'accepted' ? 'badge--live' : 'badge--error'}">${d.state === 'accepted' ? 'let in' : 'turned away'}</span>
              <button class="btn small" type="button" data-act="forget" data-id="${esc(d.id)}" title="Spotter asks about it again next time">Forget</button>`),
          )
          .join('')}</div>
        <label class="check dev-mode">
          <input type="checkbox" class="dev-ask" ${list.mode === 'open' ? '' : 'checked'} /><span class="checkbox"></span>
          <span>Ask before letting a new device in${list.mode === 'open' ? ' (off: any device with the class password gets in)' : ''}</span>
        </label>
      </details>`;
    }
    this.dlg.querySelector('.dev-body').innerHTML = html;
  }
}

/** What the teacher would recognise: the device's network name, else its program's MQTT client ID. */
function name(d) {
  const host = d.host && !/^\d+\.\d+\.\d+\.\d+$/.test(d.host) ? d.host.replace(/\.(local|lan|home|localdomain)\.?$/i, '') : '';
  return host || d.client || d.ip || d.id;
}

function details(d, now) {
  const how = { mqtt: 'MQTT', websocket: 'MQTT in a web page', video: '', teacher: 'added by hand' }[d.via] ?? d.via;
  const parts = [d.client && d.client !== name(d) ? d.client : '', how, d.ip || (d.id.includes(':') && !d.id.startsWith('ip:') ? d.id : '')];
  if (d.last && now) parts.push(ago(now - d.last, d.state === 'waiting' ? 'asked' : 'last seen'));
  return parts.filter(Boolean).join(' · ');
}

function ago(s, what) {
  if (s < 90) return `${what} just now`;
  if (s < 5400) return `${what} ${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${what} ${Math.round(s / 3600)} h ago`;
  return `${what} ${Math.round(s / 86400)} days ago`;
}
