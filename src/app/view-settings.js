// The View tab: what's drawn on the robots (both workspaces).
import { $ } from './dom.js';

export function setupViewSettings({ settings, saveSettings, robots, viewer, onFrames, onMarkerScale }) {
  const toggles = {
    showLinks: 'links',
    showJoints: 'joints',
    showFrames: 'frames',
    showLimits: 'limits',
    showCollision: 'collision',
    showNames: 'names',
  };
  for (const [id, key] of Object.entries(toggles)) {
    const el = $(id);
    el.checked = settings.display[key];
    el.addEventListener('change', () => {
      settings.display[key] = el.checked;
      robots.setDisplay({ [key]: el.checked });
      viewer.hoverDirty = true;
      if (key === 'frames') onFrames();
      saveSettings();
    });
  }
  $('showTags').checked = settings.tags;
  $('showTags').addEventListener('change', (e) => {
    settings.tags = e.target.checked;
    robots.showTagMarkers(); // and the AprilTags display reads it as it draws
    saveSettings();
  });
  $('showGrid').checked = settings.grid;
  $('showGrid').addEventListener('change', (e) => {
    settings.grid = e.target.checked;
    viewer.setGrid(settings.grid);
    saveSettings();
  });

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
    onMarkerScale();
    saveSettings();
  });
}
