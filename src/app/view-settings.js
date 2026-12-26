// The View menu: what's drawn on the robot.
import { $ } from './dom.js';

export function setupViewSettings({ settings, saveSettings, robots, viewer, onMarkerScale, onPartColors, onSoftLimits }) {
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
  };
  for (const [id, key] of Object.entries(toggles)) {
    const el = $(id);
    el.checked = settings.display[key];
    el.addEventListener('change', () => {
      settings.display[key] = el.checked;
      const changed = { [key]: el.checked };
      // Both colour the parts, so only one at a time.
      const other = { partColors: 'masses', masses: 'partColors' }[key];
      if (other && el.checked && settings.display[other]) {
        settings.display[other] = changed[other] = false;
        $(other === 'masses' ? 'showMasses' : 'showPartColors').checked = false;
      }
      robots.setDisplay(changed);
      viewer.hoverDirty = true;
      if (['partColors', 'masses', 'inertias'].includes(key)) onPartColors();
      if (key === 'softLimits') onSoftLimits();
      saveSettings();
    });
  }
  $('showGrid').checked = settings.grid;
  $('showGrid').addEventListener('change', (e) => {
    settings.grid = e.target.checked;
    viewer.setGrid(settings.grid);
    saveSettings();
  });

  viewer.flat = !settings.perspective;
  $('showPerspective').checked = settings.perspective;
  $('showPerspective').addEventListener('change', (e) => {
    settings.perspective = e.target.checked;
    viewer.flat = !settings.perspective;
    saveSettings();
  });

  const worldFrame = () => viewer.setWorldFrame({ visible: settings.originAxes, markerScale: settings.display.markerScale });
  $('showWorld').checked = settings.originAxes;
  $('showWorld').addEventListener('change', (e) => {
    settings.originAxes = e.target.checked;
    worldFrame();
    saveSettings();
  });
  worldFrame();

  const viewAxes = () => viewer.setViewAxes({
    visible: settings.viewAxes,
    at: settings.viewAxesAt,
    onMove(at) {
      settings.viewAxesAt = at;
      saveSettings();
    },
  });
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
