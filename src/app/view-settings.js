// What's drawn: the bar under the 3D view, its More menu, and the switches in the Check tab.
import { $ } from './dom.js';
import { has } from './features.js';

// Detail while moving, each twice as fine as the one before.
const MOVING = ['Fastest', 'Low', 'Medium', 'High', 'Higher', 'Highest', 'Full'];

export function setupViewSettings({ settings, saveSettings, robots, viewer, onViewAxes, onMarkerScale, onPartColors, onSoftLimits }) {
  const toggles = {
    showLinks: 'links',
    showJoints: 'joints',
    showFrames: 'frames',
    showLimits: 'limits',
    showSoftLimits: 'softLimits',
    showCollision: 'collision',
    showNames: 'names',
    showConnections: 'connections',
    showPartColors: 'partColors',
    showMasses: 'masses',
    showInertias: 'inertias',
    showDensity: 'density',
  };
  for (const [id, key] of Object.entries(toggles)) {
    const el = $(id);
    el.checked = settings.display[key];
    el.addEventListener('change', () => {
      settings.display[key] = el.checked;
      const changed = { [key]: el.checked };
      // These color the parts, so only one at a time.
      const coloring = { partColors: 'showPartColors', masses: 'showMasses', density: 'showDensity' };
      for (const [other, id] of Object.entries(coloring)) {
        if (!(key in coloring) || other === key || !el.checked || !settings.display[other]) continue;
        settings.display[other] = changed[other] = false;
        $(id).checked = false;
      }
      robots.setDisplay(changed);
      viewer.hoverDirty = true;
      if (['partColors', 'masses', 'inertias', 'density'].includes(key)) onPartColors();
      if (key === 'softLimits') onSoftLimits();
      saveSettings();
    });
  }
  const showWire = () => {
    for (const b of $('wireSeg').children) {
      b.classList.toggle('active', b.dataset.wire === settings.display.wire);
      b.setAttribute('aria-pressed', b.dataset.wire === settings.display.wire);
    }
  };
  const setWire = (wire) => {
    settings.display.wire = wire;
    robots.setDisplay({ wire });
    showWire();
    onPartColors();
    saveSettings();
  };
  $('wireSeg').addEventListener('click', ({ target }) => target.dataset.wire && setWire(target.dataset.wire));
  // Plain wires have no colors: then switching the heat map on would do nothing.
  $('showDensity').addEventListener('change', (e) => e.target.checked && settings.display.wire === 'plain' && setWire('colors'));
  showWire();
  $('showGrid').checked = settings.grid;
  $('showGrid').addEventListener('change', (e) => {
    settings.grid = e.target.checked;
    viewer.setGrid(settings.grid);
    saveSettings();
  });

  $('showHoverCard').checked = settings.hoverCard;
  $('showHoverCard').addEventListener('change', (e) => {
    settings.hoverCard = e.target.checked;
    saveSettings();
  });

  viewer.flat = !settings.perspective;
  $('showPerspective').checked = settings.perspective;
  $('showPerspective').addEventListener('change', (e) => {
    settings.perspective = e.target.checked;
    viewer.flat = !settings.perspective;
    saveSettings();
  });

  // A 3D file is shown with its own 0, 0, 0.
  const worldFrame = () => viewer.setWorldFrame(robots.file ? { visible: true, names: ['origin'], markerScale: 0.5 } : { visible: settings.originAxes, markerScale: settings.display.markerScale });
  robots.addEventListener('file', worldFrame);
  $('showWorld').checked = settings.originAxes;
  $('showWorld').addEventListener('change', (e) => {
    settings.originAxes = e.target.checked;
    worldFrame();
    saveSettings();
  });
  worldFrame();

  const viewAxes = () => {
    viewer.setViewAxes({
      visible: settings.viewAxes,
      at: settings.viewAxesAt,
      below: has('tools.look from') ? 30 : 0, // its button
      onMove(at) {
        settings.viewAxesAt = at;
        saveSettings();
        onViewAxes();
      },
    });
    onViewAxes();
  };
  $('showViewAxes').checked = settings.viewAxes;
  $('showViewAxes').addEventListener('change', (e) => {
    settings.viewAxes = e.target.checked;
    viewAxes();
    saveSettings();
  });
  viewAxes();

  const opacity = $('opacity');
  const showOpacity = () => ($('opacityOut').textContent = `${Math.round(settings.display.opacity * 100)}%`);
  opacity.value = settings.display.opacity;
  showOpacity();
  opacity.addEventListener('input', () => {
    settings.display.opacity = Number(opacity.value);
    robots.setDisplay({ opacity: settings.display.opacity });
    showOpacity();
    saveSettings();
  });

  const moving = $('movingDetail');
  const showMoving = () => {
    const level = MOVING[settings.movingDetail];
    viewer.movingDetail = level === 'Full' ? Infinity : 75 * 2 ** settings.movingDetail;
    $('movingOut').textContent = level;
    moving.setAttribute('aria-valuetext', level);
  };
  moving.value = settings.movingDetail;
  showMoving();
  moving.addEventListener('input', () => {
    settings.movingDetail = Number(moving.value);
    showMoving();
    viewer.previewMoving();
    saveSettings();
  });

  const marker = $('markerScale');
  const showMarker = () => ($('markerOut').textContent = `${settings.display.markerScale.toFixed(2)}×`);
  marker.value = Math.log2(settings.display.markerScale);
  showMarker();
  marker.addEventListener('input', () => {
    settings.display.markerScale = 2 ** Number(marker.value);
    robots.setDisplay({ markerScale: settings.display.markerScale });
    showMarker();
    worldFrame();
    onMarkerScale();
    saveSettings();
  });
}
