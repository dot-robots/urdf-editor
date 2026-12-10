// The Model workspace: one robot's URDF in the editor, its joints on sliders. The robot sits alone
// at the origin and MQTT is ignored, so what you see is the file.
import { MOVABLE_TYPES } from '../urdf/parser.js';
import { $, esc } from '../app/dom.js';
import { download } from '../app/files.js';
import { createEditor } from './editor.js';
import { JointPanel, sliderRange } from './joints.js';

/**
 * app: the shared objects (settings, viewer, robots, backend, toast, state) plus, called later,
 * app.live (the other workspace), app.setWorkspace and app.showTooltip.
 */
export function createModel(app) {
  const { settings, saveSettings, viewer, robots, backend, toast, state } = app;
  const inModel = () => state.workspace === 'model';
  let editorTarget = null; // what the editor cursor is on

  // ---- joints panel ---------------------------------------------------------------------------------
  const panel = new JointPanel($('jointList'), $('jointCount'), {
    onInput: (name, value) => setJoint(robots.active, name, value),
    onHover(name) {
      const view = robots.active?.view;
      if (viewer.drag || !view) return;
      view.highlight(name ? { kind: 'joint', name } : null);
      view.setActiveJoint(name);
      panel.setHot(name);
    },
    onReveal: (name) => reveal('joint', name),
  });
  let panelSignature = null;

  function setJoint(e, name, value) {
    if (!e?.view || !settings.manual || robots.isLive(e)) return;
    const v = e.view.setValue(name, value);
    e.remembered.set(name, v);
    robots.jointsChanged(e);
    if (e === robots.active) panel.refresh();
    if (state.hover) app.showTooltip();
  }

  function jointSignature(e) {
    if (!e?.model) return `none:${e?.id}`;
    return (
      e.id +
      JSON.stringify([...e.model.joints.values()].map((j) => [j.name, j.type, j.limit?.lower, j.limit?.upper, j.mimic?.joint, j.mimic?.multiplier, j.mimic?.offset]))
    );
  }

  function syncPanel(force = false) {
    const e = robots.active;
    const live = !!e && robots.isLive(e);
    panel.setSettings({ live, respectLimits: settings.respectLimits && !live });
    const sig = jointSignature(e);
    if (force || sig !== panelSignature) {
      const scroll = $('jointList').scrollTop;
      panel.build(e?.view || null);
      panelSignature = sig;
      $('jointList').scrollTop = scroll;
    } else {
      panel.robot = e?.view || null;
      panel.refresh();
    }
    $('jointsRobot').textContent = e ? e.name : 'Joints';
    $('jointsRobot').title = e ? `Joints of ${e.name}` : '';
    updateLiveBanner();
  }

  /** Say so when live joint states are arriving but deliberately not shown. */
  function updateLiveBanner() {
    const e = robots.active;
    const el = $('liveBanner');
    if (!inModel() || !e || !robots.streaming(e)) {
      el.hidden = true;
      el.dataset.html = '';
      return;
    }
    const hz = e.jointRate.hz;
    const html = `<span class="state-dot on"></span><span><b>${esc(e.topics.joints)}</b> is live${hz ? ` (${hz < 10 ? hz.toFixed(1) : Math.round(hz)} Hz)` : ''}. It's ignored while you edit, so the sliders are yours.</span><button class="btn small" data-live="open">Open Live</button>`;
    el.hidden = false;
    if (el.dataset.html !== html) {
      el.dataset.html = html;
      el.innerHTML = html;
    }
  }
  $('liveBanner').addEventListener('click', (ev) => {
    if (ev.target.closest('[data-live="open"]')) app.setWorkspace('live');
  });
  setInterval(updateLiveBanner, 1000);

  function setupJointControls() {
    const modeSeg = $('modeSeg');
    const applyMode = () => {
      for (const b of modeSeg.children) b.classList.toggle('active', (b.dataset.mode === 'manual') === settings.manual);
      viewer.manualMode = inModel() && settings.manual;
      panel.setSettings({ manual: settings.manual });
      $('zeroBtn').disabled = $('randomBtn').disabled = !settings.manual;
      app.updateHint();
    };
    modeSeg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      settings.manual = b.dataset.mode === 'manual';
      applyMode();
      saveSettings();
    });
    applyMode();

    const respect = $('respectLimits');
    respect.checked = settings.respectLimits;
    respect.addEventListener('change', () => {
      settings.respectLimits = respect.checked;
      robots.setRespectLimits(respect.checked);
      syncPanel(true);
      if (state.hover) app.showTooltip();
      saveSettings();
    });

    const unitSeg = $('unitSeg');
    const applyUnits = () => {
      for (const b of unitSeg.children) b.classList.toggle('active', (b.dataset.unit === 'deg') === settings.degrees);
      panel.setSettings({ degrees: settings.degrees });
    };
    unitSeg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      settings.degrees = b.dataset.unit === 'deg';
      applyUnits();
      saveSettings();
    });
    applyUnits();

    const eachIndependent = (fn) => {
      const e = robots.active;
      if (!e?.view || robots.isLive(e)) return;
      for (const name of e.view.values.keys()) fn(e, name, e.view.joints.get(name).data);
      robots.jointsChanged(e);
      panel.refresh();
      if (state.hover) app.showTooltip();
    };
    $('zeroBtn').addEventListener('click', () => eachIndependent((e, name) => e.remembered.set(name, e.view.setValue(name, 0))));
    $('randomBtn').addEventListener('click', () =>
      eachIndependent((e, name, j) => {
        const [lo, hi] = sliderRange(j, true);
        e.remembered.set(name, e.view.setValue(name, lo + Math.random() * (hi - lo)));
      }),
    );
    $('jointFilter').addEventListener('input', (e) => panel.setSettings({ filter: e.target.value }));
  }

  // ---- editor -----------------------------------------------------------------------------------------
  let parseTimer = null;
  let pendingParse = null;
  const editor = createEditor($('editorHost'), {
    dark: document.documentElement.dataset.theme === 'dark',
    onChange(text) {
      const e = robots.active;
      if (!e) return;
      pendingParse = { e, text };
      clearTimeout(parseTimer);
      parseTimer = setTimeout(flushParse, 220);
      // Dirty state shows immediately, not after the debounce.
      const dirty = e.source === 'path' && text !== e.savedText;
      if (dirty !== e.dirty) {
        e.dirty = dirty;
        updateEditorChrome();
        app.live.robotsPanel.render();
      }
    },
    onCursor(target) {
      editorTarget = target;
      applyEditorTarget();
    },
  });

  function flushParse() {
    clearTimeout(parseTimer);
    if (!pendingParse) return;
    const { e, text } = pendingParse;
    pendingParse = null;
    if (robots.entries.includes(e)) robots.setText(e, text);
  }

  /** Show the active robot's document in the editor. */
  function showInEditor(e) {
    flushParse();
    if (!e) {
      editor.setState(editor.createState(''), { readOnly: true });
      updateEditorChrome();
      return;
    }
    if (!e.editorState) e.editorState = editor.createState(e.text);
    editor.setState(e.editorState, { readOnly: e.readOnly });
    editor.setDiagnostics(e.diagnostics);
    updateEditorChrome();
  }

  // Remember each robot's editor state (undo history, cursor) when switching away.
  let editorOwner = null;
  function switchEditorTo(e) {
    if (editorOwner && robots.entries.includes(editorOwner)) editorOwner.editorState = editor.view.state;
    editorOwner = e;
    showInEditor(e);
  }

  /** Text changed outside the editor (reloaded from disk). */
  function syncEditorText(e) {
    if (e === editorOwner) {
      if (editor.getText() !== e.text) editor.setText(e.text);
      editor.setReadOnly(e.readOnly);
    } else if (e.editorState && e.editorState.doc.toString() !== e.text) {
      e.editorState = e.editorState.update({ changes: { from: 0, to: e.editorState.doc.length, insert: e.text } }).state;
    }
  }

  /** The robot's URDF as it is now, edits included. */
  const textOf = (e) => (e === editorOwner ? editor.getText() : e.text);

  function updateEditorChrome() {
    const e = robots.active;
    const sel = $('editorRobot');
    sel.innerHTML = robots.entries.map((x) => `<option value="${x.id}">${x.dirty ? '● ' : ''}${esc(x.name || x.path || 'robot')}</option>`).join('') || '<option>no robot</option>';
    sel.value = e?.id || '';
    sel.disabled = robots.entries.length < 2;
    $('robotName').textContent = e?.name || 'no robot';
    document.title = !inModel() ? 'Live · Dot Robots Viewer' : e ? `${e.name} · Dot Robots Viewer` : 'Dot Robots · URDF Viewer';

    const canSave = e?.source === 'path' && backend.server && !e.readOnly;
    $('saveBtn').hidden = !canSave;
    $('saveBtn').disabled = !e?.dirty;
    $('saveBtn').textContent = e?.dirty ? 'Save' : 'Saved';
    $('roBadge').hidden = !(e?.readOnly && e.source === 'path');

    const banner = $('editorBanner');
    if (e?.diskChanged) {
      banner.hidden = false;
      banner.innerHTML = `<span>The file changed on disk, and you have unsaved edits.</span><button class="btn small" data-banner="reload">Load the file</button><button class="btn small" data-banner="keep">Keep mine</button>`;
    } else if (e?.loadError) {
      banner.hidden = false;
      banner.innerHTML = `<span><b>Couldn't read ${esc(e.path)}</b>: ${esc(e.loadError)}</span><button class="btn small" data-banner="retry">Retry</button>`;
    } else if (e?.local) {
      banner.hidden = false;
      banner.innerHTML = `<span>Opened from this computer: meshes have to be opened again after a reload.</span><button class="btn small" data-action="add-meshes">Add meshes</button>`;
    } else banner.hidden = true;

    updateStatus();
    updateFooter();
  }

  $('editorBanner').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-banner]');
    const e = robots.active;
    if (!b || !e) return;
    if (b.dataset.banner === 'reload' || b.dataset.banner === 'retry') {
      e.dirty = false;
      await robots.load(e, { force: true });
      syncEditorText(e);
    } else if (b.dataset.banner === 'keep') {
      e.diskChanged = false;
      e.mtime = Date.now() / 1000; // don't ask again for this change
    }
    updateEditorChrome();
  });

  $('editorRobot').addEventListener('change', (ev) => robots.setActive(ev.target.value));
  $('robotChip').addEventListener('click', () => {
    if (settings.editorCollapsed) setCollapsed(false);
    $('editorRobot').focus();
  });

  function updateStatus() {
    const e = robots.active;
    const el = $('status');
    const set = (kind, text, detail = '') => {
      el.className = `status ${kind}`;
      el.textContent = text;
      el.title = [text, detail, 'Click to list problems'].filter(Boolean).join('\n');
    };
    if (!e) return set('', '');
    if (e.loading) return set('', 'Loading…');
    if (e.loadError && !e.view) return set('error', 'File error', e.loadError);
    if (e.parseError) {
      const doc = editor.view.state.doc;
      const line = doc.lineAt(Math.min(e.parseError.from, doc.length)).number;
      return set('error', `Line ${line}: ${e.parseError.message}`, e.view ? 'Showing the last valid robot.' : '');
    }
    const errors = e.diagnostics.filter((d) => d.severity === 'error').length;
    const warnings = e.diagnostics.filter((d) => d.severity === 'warning').length;
    if (errors) set('error', `${errors} problem${errors > 1 ? 's' : ''} · click to view`);
    else if (warnings) set('warn', `${warnings} warning${warnings > 1 ? 's' : ''}`);
    else set('ok', 'Valid URDF');
  }
  $('status').addEventListener('click', () => editor.openDiagnostics());

  function updateFooter() {
    const foot = $('editorFoot');
    const e = robots.active;
    const robot = e?.view;
    if (!robot) {
      foot.textContent = '';
      return;
    }
    const m = robot.model;
    const movable = [...m.joints.values()].filter((j) => MOVABLE_TYPES.has(j.type)).length;
    const meshCount = [...m.links.values()].reduce((n, l) => n + l.visuals.filter((v) => v.geometry?.type === 'mesh').length, 0);
    let html =
      `<span class="stat"><b>${m.links.size}</b> links</span>` +
      `<span class="stat"><b>${m.joints.size}</b> joints (${movable} movable)</span>` +
      `<span class="stat"><b>${m.materials.size}</b> materials</span>` +
      (meshCount ? `<span class="stat"><b>${meshCount}</b> mesh visuals</span>` : '');
    const errs = robot.meshErrors;
    if (errs.length) {
      const fix =
        e.source === 'path'
          ? `Check the paths, or add the folder that contains the package to <code>packagePaths</code> in the server config.`
          : `<button class="linkish" data-action="open-folder">Open the robot's package folder</button> or <button class="linkish" data-action="add-meshes">add mesh files</button>.`;
      html += `<div class="mesh-warn"><b>${errs.length} mesh${errs.length > 1 ? 'es' : ''} could not be loaded.</b> ${fix}
        <ul>${errs.map((x) => `<li title="${esc(x.error)}">${esc(x.filename)}</li>`).join('')}</ul></div>`;
    }
    foot.innerHTML = html;
  }

  /** Jump the editor to a link/joint definition. */
  function reveal(kind, name) {
    const e = robots.active;
    const def = kind === 'joint' ? e?.model?.joints.get(name) : e?.model?.links.get(name);
    if (!def) return;
    if (settings.editorCollapsed) setCollapsed(false);
    const text = editor.getText();
    const quoted = text.indexOf(`"${name}"`, def.pos.from);
    if (quoted >= 0 && quoted - def.pos.from < 400) editor.reveal(quoted + 1, quoted + 1 + name.length);
    else editor.reveal(def.pos.from + 1, def.pos.to);
  }

  // ---- editor cursor -> the part in 3D ------------------------------------------------------------------
  function targetLabel(t, e) {
    const link = e.model?.links.get(t.link);
    switch (t.kind) {
      case 'link':
        return `link · ${t.name}`;
      case 'visual':
        return `visual${link?.visuals.length > 1 ? ` ${t.index + 1}/${link.visuals.length}` : ''} · ${t.link}`;
      case 'collision':
        return `collision${link?.collisions.length > 1 ? ` ${t.index + 1}/${link.collisions.length}` : ''} · ${t.link}`;
      case 'inertial':
        return `centre of mass · ${t.link}${link?.inertial ? ` · ${+link.inertial.mass.toFixed(3)} kg` : ''}`;
      case 'joint': {
        const j = e.model?.joints.get(t.name);
        return j ? `joint · ${t.name} → moves ${j.child}` : `joint · ${t.name}`;
      }
      case 'material':
        return `material · ${t.name}`;
    }
    return '';
  }

  function applyEditorTarget() {
    const e = robots.active;
    for (const x of robots.entries) if (x !== e) x.view?.setEditorTarget(null);
    if (!e?.view || !editorTarget || settings.editorCollapsed || !inModel()) {
      e?.view?.setEditorTarget(null);
      viewer.setFocus([]);
      return;
    }
    const objects = e.view.setEditorTarget(editorTarget);
    viewer.setFocus(objects, targetLabel(editorTarget, e));
    viewer.hoverDirty = true;
  }

  // ---- saving -------------------------------------------------------------------------------------------
  async function saveRobot(e) {
    if (!e || e.source !== 'path' || e.readOnly) return;
    if (e === robots.active) flushParse();
    if (e === editorOwner) e.text = editor.getText();
    try {
      await robots.saveToDisk(e);
      toast(`Saved ${e.path.split('/').pop()}`);
    } catch (err) {
      toast(`Couldn't save: ${err.message}`, true);
    }
    updateEditorChrome();
    app.live.robotsPanel.render();
  }
  $('saveBtn').addEventListener('click', () => saveRobot(robots.active));

  const downloadRobot = (e) => download(`${(e.name || 'robot').replace(/[^\w.-]+/g, '_')}.urdf`, textOf(e));
  $('downloadBtn').addEventListener('click', () => robots.active && downloadRobot(robots.active));

  // ---- the editor pane: resizable, collapsible ----------------------------------------------------------
  function setCollapsed(c) {
    settings.editorCollapsed = c;
    $('layout').classList.toggle('editor-collapsed', c);
    saveSettings();
    applyEditorTarget();
  }

  function setupLayout() {
    const layout = $('layout');
    const applyWidth = () => {
      layout.style.setProperty('--editor-w', `${settings.editorWidth}px`);
      layout.style.setProperty('--left-live-w', `${settings.leftLiveWidth}px`);
    };
    applyWidth();
    layout.classList.toggle('editor-collapsed', settings.editorCollapsed);

    const splitter = $('splitter');
    splitter.addEventListener('pointerdown', (e) => {
      splitter.setPointerCapture(e.pointerId);
      splitter.classList.add('dragging');
      const move = (ev) => {
        const max = window.innerWidth - 320 - 280;
        const w = Math.round(Math.min(Math.max(ev.clientX, 240), Math.max(max, 240)));
        if (document.documentElement.dataset.ws === 'live') settings.leftLiveWidth = w;
        else settings.editorWidth = w;
        applyWidth();
      };
      const up = () => {
        splitter.classList.remove('dragging');
        splitter.removeEventListener('pointermove', move);
        saveSettings();
      };
      splitter.addEventListener('pointermove', move);
      splitter.addEventListener('pointerup', up, { once: true });
    });
    $('collapseEditor').addEventListener('click', () => setCollapsed(true));
    $('expandEditor').addEventListener('click', () => setCollapsed(false));

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        const a = robots.active;
        if (a?.source === 'path') saveRobot(a);
        else if (a) download(`${(a.name || 'robot').replace(/[^\w.-]+/g, '_')}.urdf`, editor.getText());
      }
    });
    window.addEventListener('beforeunload', (e) => {
      if (robots.entries.some((x) => x.dirty)) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  // ---- the robots changed ---------------------------------------------------------------------------------
  robots.addEventListener('list', () => updateEditorChrome());
  robots.addEventListener('active', () => {
    switchEditorTo(robots.active);
    syncPanel(true);
    if (inModel() && state.booted && robots.active?.view) viewer.frame(true); // a different robot to edit
  });
  robots.addEventListener('rebuilt', (ev) => {
    const e = ev.detail;
    if (e !== robots.active) return;
    if (e === editorOwner) editor.setDiagnostics(e.diagnostics);
    syncPanel();
    applyEditorTarget();
    updateEditorChrome();
  });
  robots.addEventListener('meshes', (ev) => {
    if (ev.detail !== robots.active) return;
    updateFooter();
    applyEditorTarget();
  });
  robots.addEventListener('values', (ev) => {
    if (ev.detail === robots.active) panel.refresh();
  });
  robots.addEventListener('disk', (ev) => {
    const { entry: e, reloaded } = ev.detail;
    if (reloaded) {
      syncEditorText(e);
      toast(`Reloaded ${e.name}: the file changed on disk`);
    } else updateEditorChrome();
  });

  // ---- the 3D view, while in Model ------------------------------------------------------------------------
  const view = {
    onClick(pick) {
      if (!pick) {
        // Click on empty space: drop the editor outline.
        viewer.setFocus([]);
        robots.active?.view?.setEditorTarget(null);
        editor.clearFocus();
        editorTarget = null;
        return;
      }
      const e = pick.robot?.entry;
      if (e && e !== robots.active) robots.setActive(e.id);
      reveal(pick.kind === 'joint' ? 'joint' : 'link', pick.name);
    },
    onDragJoint: (robot, name, value) => setJoint(robot.entry, name, value),
    onDragStart(robot, name) {
      if (robot.entry !== robots.active) return;
      panel.setHot(name);
      panel.scrollTo(name);
    },
    onDragEnd: () => panel.setHot(null),
  };

  return {
    editor,
    view,
    setup() {
      setupJointControls();
      setupLayout();
    },
    /** About to leave Model: apply the edit that's waiting for the typing to pause. */
    flushParse,
    /** Switched to (or away from) Model. */
    enter(ws) {
      viewer.manualMode = ws === 'model' && settings.manual;
      panel.setHot(null);
      applyEditorTarget();
      syncPanel(true);
      updateEditorChrome();
    },
    /** Open a robot here, optionally at the part that was double-clicked. */
    edit(e, pick) {
      if (pick) reveal(pick.kind === 'joint' ? 'joint' : 'link', pick.name);
      else if (settings.editorCollapsed) setCollapsed(false);
    },
    setHot: (name) => panel.setHot(name),
    /** The robot is being removed. */
    forget(e) {
      if (editorOwner === e) editorOwner = null;
    },
    booted() {
      switchEditorTo(robots.active);
      syncPanel(true);
    },
    applyEditorTarget,
    setDark: (dark) => editor.setDark(dark),
    syncEditorText,
    textOf,
    saveRobot,
    downloadRobot,
    updateEditorChrome,
  };
}
