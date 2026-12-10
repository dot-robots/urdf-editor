// The Live workspace: every robot at its place in the world, moved by MQTT (joint states, poses,
// AprilTags), with sensor displays. Nothing is edited here: double-click a robot to edit it in Model.
import { $, esc } from '../app/dom.js';
import { STORE } from '../app/settings.js';
import { RobotsPanel, DisplaysPanel } from './panels.js';
import { SpotterDevices } from './devices.js';
import { printTags, parseIds } from './apriltags/tag36h11.js';

/**
 * app: the shared objects (settings, viewer, robots, frames, displays, hub, backend, toast, state,
 * config) plus, called later, app.model, app.editRobot, app.setTab and app.scheduleConfigSave.
 */
export function createLive(app) {
  const { settings, viewer, robots, frames, displays, hub, backend, toast, state, tooltip } = app;
  const inLive = () => state.workspace === 'live';

  // ---- the Robots and Displays tabs -------------------------------------------------------------------
  const robotsPanel = new RobotsPanel($('robotList'), {
    robots,
    onActivate(e) {
      robots.setActive(e.id);
      if (document.documentElement.dataset.ws === 'model') app.setLeftTab('urdf');
    },
    onFocus(e) {
      if (e.view) viewer.frame(true, [e.view]);
    },
    onEdit: (e) => app.editRobot(e),
    onHide: (e) => robots.setVisible(e, !e.visible),
    async onRemove(e) {
      if (e.dirty && !confirm(`${e.name} has unsaved changes. Remove it anyway?`)) return;
      if (!e.dirty && !confirm(`Remove ${e.name} from the viewer?${e.source === 'path' ? ' (The URDF file is not deleted.)' : ''}\n\nTo just stop showing it, use Hide (or the eye) instead.`)) return;
      app.model.forget(e);
      robots.remove(e);
    },
    async onReload(e) {
      if (e.dirty && !confirm('Discard your unsaved edits and load the file from disk?')) return;
      e.dirty = false;
      await robots.load(e, { force: true });
      app.model.syncEditorText(e);
      toast(`Reloaded ${e.name}`);
    },
    onSave: (e) => app.model.saveRobot(e),
    onDownload: (e) => app.model.downloadRobot(e),
  });

  const displaysPanel = new DisplaysPanel($('displayList'), $('addDisplayMenu'), {
    displays,
    onOpenTags: () => app.setLeftTab('tags'),
    onAdd(type) {
      const cfg = {};
      if (type === 'trail' || type === 'axes') {
        const e = robots.active;
        const tip = e?.model && deepestLink(e.model);
        if (tip) cfg.frame = `${e.name}/${tip}`;
      }
      return displays.add(type, cfg);
    },
  });

  displays.addEventListener('config', (e) => displaysPanel.refreshBody(e.detail.id));

  // ---- the AprilTags tab: the AprilTags display's tags and Spotter's tag settings, and printing tags ----
  function renderTagsPage() {
    const host = $('tagsPage');
    if (host.hidden) return;
    const d = displays.items.find((x) => x.constructor.type === 'apriltags');
    if (d && host.dataset.display === d.id && d.ui?.el?.isConnected && host.contains(d.ui.el)) return; // already shown
    host.dataset.display = d?.id || '';
    const size = Math.round(1000 * (Number(d?.pi?.cfg?.tag_size) || 0.1));
    host.innerHTML = `<div class="tags-print">
        <label class="field"><span>Print tags</span><input type="text" class="tp-ids" value="0-3" title="IDs: 0-3, 7…"></label>
        <label class="field"><span>Size (mm)</span><input type="number" class="tp-size" min="10" max="180" value="${size}"></label>
        <button class="btn small" type="button">Print…</button>
      </div>
      <p class="field-help">Tag 0 marks the world (tape it to the floor). Give each robot its own tag, then pick the robot next to the tag below.</p>
      ${d ? '<div class="tags-body"></div>' : `<div class="list-empty">Nothing is reading tags yet.<br><button class="btn btn-primary" type="button" data-add-tags>Show Spotter's tags</button></div>`}`;
    host.querySelector('.tags-print .btn').addEventListener('click', () => {
      const ids = parseIds(host.querySelector('.tp-ids').value);
      const mm = Number(host.querySelector('.tp-size').value);
      if (!ids.length || !(mm >= 10)) return toast('Give some tag IDs (e.g. 0-3) and a size in mm.', true);
      if (!printTags(ids, mm)) toast('The browser blocked the new tab: allow pop-ups for the viewer.', true);
    });
    host.querySelector('[data-add-tags]')?.addEventListener('click', () => {
      displays.add('apriltags', { topic: 'ceiling_cam/tags' });
      renderTagsPage();
    });
    if (d) d.renderSettings(host.querySelector('.tags-body'));
  }
  displays.addEventListener('list', () => renderTagsPage());

  /** The link furthest from the root: the arm's tool, say. New trails and axes start there. */
  function deepestLink(model) {
    let best = model.roots[0];
    let bestDepth = -1;
    const walk = (link, depth) => {
      const kids = model.childJoints.get(link) || [];
      if (!kids.length && depth > bestDepth) {
        best = link;
        bestDepth = depth;
      }
      for (const jn of kids) walk(model.joints.get(jn).child, depth + 1);
    };
    if (best) walk(best, 0);
    return best;
  }

  setInterval(() => {
    robotsPanel.tick();
    displaysPanel.tick();
  }, 1000);

  // From an AprilTags display's tag row: this tag is on that robot (or on none).
  function assignTag(id, robotId) {
    const before = robots.entries.filter((e) => e.tag.id === id).map((e) => e.id);
    robots.assignTag(id, robotId);
    for (const rid of new Set([...before, robotId].filter(Boolean))) robotsPanel.refreshBody(rid);
    const e = robotId && robots.byId(robotId);
    if (e) toast(`Tag ${id} is on ${e.name}. Set where it sits on the robot in its settings (Robots tab).`);
  }

  // ---- MQTT ----------------------------------------------------------------------------------------------
  function loadAuth() {
    try {
      return JSON.parse(localStorage.getItem(STORE.auth) || '{}');
    } catch {
      return {};
    }
  }

  function connectMqtt() {
    const u = $('mqttUrl').value.trim() || backend.defaultMqttUrl();
    const creds = { username: $('mqttUser').value.trim(), password: $('mqttPass').value };
    localStorage.setItem(STORE.auth, JSON.stringify(creds));
    app.config.mqtt = { ...app.config.mqtt, url: $('mqttUrl').value.trim() };
    app.scheduleConfigSave();
    hub.connect(u, creds);
  }

  function setupMqtt() {
    const auth = loadAuth();
    // Spotter asks the teacher about new devices: shown when logged in to Spotter as teacher.
    new SpotterDevices({ hub, toast, row: $('mqttDevices'), button: $('mqttDevicesBtn'), text: $('mqttDevicesText'), badge: $('mqttWaiting') });
    $('mqttUser').value = auth.username || '';
    $('mqttPass').value = auth.password || '';

    hub.addEventListener('state', () => {
      const s = hub.state;
      $('mqttDot').className = `state-dot ${s === 'connected' ? 'on' : s === 'connecting' ? 'busy' : s === 'error' ? 'err' : ''}`;
      $('wsLiveDot').className = $('mqttDot').className;
      $('wsLiveDot').title = s === 'connected' ? 'MQTT connected' : '';
      let host = '';
      try {
        host = new URL(hub.url).host;
      } catch {
        /* invalid URL */
      }
      // The address goes in its own span: a phone's narrow top bar shows just "MQTT" and the dot.
      const where = s === 'connected' ? host : s === 'connecting' ? 'connecting…' : '';
      $('mqttLabel').replaceChildren('MQTT', ...(where ? [Object.assign(document.createElement('span'), { className: 'wide-only', textContent: ` · ${where}` })] : []));
      // (A Spotter holds a new device's login while it asks the teacher.)
      const stillTrying = hub.attempts > 1 ? ' Still trying: is the address right? (A Spotter asks the teacher before a new device joins.)' : '';
      $('mqttStatus').textContent = { connected: `Connected to ${host}`, connecting: `Connecting to ${host}…${stillTrying}`, error: `Error: ${hub.error}`, disconnected: 'Not connected' }[s];
      $('mqttStatus').className = `mqtt-status ${s}`;
      $('mqttConnect').textContent = s === 'disconnected' || s === 'error' ? 'Connect' : 'Disconnect';
      $('mqttScan').disabled = s !== 'connected';
    });

    $('mqttConnect').addEventListener('click', () => {
      if (hub.state === 'connected' || hub.state === 'connecting') {
        hub.disconnect();
        return;
      }
      connectMqtt();
    });
    $('mqttUrl').addEventListener('keydown', (e) => e.key === 'Enter' && connectMqtt());
    $('mqttAuto').addEventListener('change', (e) => {
      app.config.mqtt = { ...app.config.mqtt, autoConnect: e.target.checked };
      app.scheduleConfigSave();
    });

    let stopScan = null;
    $('mqttScan').addEventListener('click', () => {
      if (stopScan) return;
      stopScan = hub.discover();
      $('mqttScan').textContent = 'Scanning…';
      const timer = setInterval(renderTopics, 400);
      setTimeout(() => {
        stopScan();
        stopScan = null;
        clearInterval(timer);
        renderTopics();
        $('mqttScan').textContent = 'Scan';
      }, 4000);
    });
    $('mqttTopics').addEventListener('click', (e) => {
      const t = e.target.closest('[data-topic]');
      if (!t) return;
      navigator.clipboard?.writeText(t.dataset.topic).catch(() => {});
      toast(`Copied "${t.dataset.topic}"`);
    });
  }

  /** The topics seen on the broker: in the MQTT menu, and as suggestions in every topic field. */
  function renderTopics() {
    const topics = [...hub.seen.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    $('mqttTopics').innerHTML = topics.length
      ? topics
          .map(([t, s]) => {
            const rate = hub.topicRate(t);
            const size = s.bytes > 1024 ? `${(s.bytes / 1024).toFixed(1)} kB` : `${s.bytes} B`;
            return `<button class="topic-row" data-topic="${esc(t)}" title="Click to copy"><span>${esc(t)}</span><small>${rate ? `${rate.toFixed(1)} Hz · ` : ''}${size}</small></button>`;
          })
          .join('')
      : '<small>No messages seen yet.</small>';
    $('topicList').innerHTML = topics.map(([t]) => `<option value="${esc(t)}"></option>`).join('');
  }

  // ---- frames ------------------------------------------------------------------------------------------------
  // Which frame ids mean "the world" (RViz's fixed frame); shared with everyone via the config.
  $('fixedFrames').addEventListener('change', (ev) => {
    const list = ev.target.value.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
    frames.setFixedFrames(list);
    ev.target.value = frames.fixed.join(', ');
    app.config.fixedFrames = frames.fixed;
    for (const e of robots.entries) robots.applyPose(e);
    frameListDirty = true;
    updateWorldFrame();
    app.scheduleConfigSave();
  });

  /** With Frames on: axes at the world origin, labelled with the fixed frame names. */
  function updateWorldFrame() {
    viewer.setWorldFrame({ visible: inLive() && settings.display.frames, names: frames.fixed, markerScale: settings.display.markerScale });
  }

  // Frame names for the frame inputs (robot/link).
  let frameListDirty = true;
  setInterval(() => {
    if (!frameListDirty) return;
    frameListDirty = false;
    $('frameList').innerHTML = frames.list().map((f) => `<option value="${esc(f)}"></option>`).join('');
  }, 1500);

  // ---- the robots and displays changed ---------------------------------------------------------------------
  robots.addEventListener('list', () => {
    robotsPanel.render();
    $('robotCount').textContent = robots.entries.length || '';
    frameListDirty = true;
  });
  robots.addEventListener('active', () => robotsPanel.render());
  robots.addEventListener('meshes', () => robotsPanel.render());
  displays.addEventListener('frames', () => (frameListDirty = true));
  displays.addEventListener('list', () => {
    displaysPanel.render();
    $('displayCount').textContent = displays.items.length || '';
  });

  // ---- the 3D view, while in Live ---------------------------------------------------------------------------
  const view = {
    // Clicking a robot selects it in the list (double-click edits it).
    onClick(pick) {
      const e = pick?.robot?.entry;
      if (e) {
        robots.setActive(e.id);
        robotsPanel.reveal(e.id);
      }
    },
  };
  viewer.renderer.domElement.addEventListener('dblclick', (ev) => {
    if (!inLive()) return;
    const pick = viewer.pick(ev.clientX, ev.clientY);
    if (pick?.robot?.entry) app.editRobot(pick.robot.entry, pick);
  });

  /** Live's keys: T adds a trail to the link under the mouse, H hides the robot under it. */
  function key(k) {
    const hover = state.hover;
    if (k === 't' && hover?.pick.robot && hover.pick.kind !== 'joint') {
      const e = hover.pick.robot.entry;
      const frame = `${e.name}/${hover.pick.name}`;
      if (displays.items.some((d) => d.constructor.type === 'trail' && d.cfg.frame === frame)) return toast(`${frame} already has a trail`);
      displays.add('trail', { frame });
      app.setTab('displays');
      toast(`Added a trail for ${frame}`);
    } else if (k === 'h') {
      // Hide the robot under the mouse, else the selected one.
      const target = hover?.pick.robot?.entry || robots.active;
      if (!target?.visible) return;
      robots.setVisible(target, false);
      state.hover = null;
      tooltip.hide();
      toast(`Hid ${target.name}. Show it again with its eye in the Robots tab`, false, { label: 'Undo', run: () => robots.setVisible(target, true) });
    }
  }

  return {
    robotsPanel,
    displaysPanel,
    renderTagsPage,
    view,
    key,
    assignTag,
    updateWorldFrame,
    setup: setupMqtt,
    /** The server (or this browser) said how things were set up. */
    load(config) {
      $('mqttUrlHelp').textContent = backend.server && backend.info.bridge !== false
        ? `Leave empty to use the viewer's built-in bridge to the broker at ${backend.info.broker}.`
        : 'Your broker needs a WebSocket listener (Mosquitto: "listener 9001" + "protocol websockets").';
      $('mqttUrl').placeholder = backend.defaultMqttUrl();
      $('mqttUrl').value = config.mqtt?.url || '';
      frames.setFixedFrames(config.fixedFrames);
      $('fixedFrames').value = frames.fixed.join(', ');
      updateWorldFrame();
      $('mqttAuto').checked = config.mqtt?.autoConnect !== false;
    },
    booted() {
      robotsPanel.render();
      displaysPanel.render();
      $('displayCount').textContent = displays.items.length || '';
    },
    connectIfWanted(config) {
      if (config.mqtt?.autoConnect !== false && (config.mqtt?.url || backend.server)) connectMqtt();
    },
  };
}
