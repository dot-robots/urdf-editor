// The scroll wheel on sliders: it moves one only after the pointer was moved onto it. A slider that comes under the
// pointer while the page scrolls is scrolled past.
const PAUSE = 300; // ms without scrolling: what comes after is a new scroll

/** Sliders get their 'input' event. One that handles the wheel itself cancels its 'slide' event (detail: notches, up is more). */
export function setupSliderWheel() {
  let slider = null; // the pointer was moved onto this one
  let scrolling = null; // what the scroll going on is for: a slider, or the page
  let last = 0;
  let at = null; // where the pointer was when it last scrolled the page

  document.addEventListener('pointermove', (e) => {
    if (at && at.x === e.clientX && at.y === e.clientY) return; // browsers say it moved when the page did
    at = null;
    slider = e.target.matches?.('.dot-range') ? e.target : null;
  }, true);

  document.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) return; // zooming the page
    const now = performance.now();
    if (now - last > PAUSE || (scrolling !== 'page' && scrolling !== e.target)) scrolling = slider && slider === e.target && !slider.disabled ? slider : 'page';
    last = now;
    if (scrolling === 'page') {
      at = { x: e.clientX, y: e.clientY };
      slider = null;
      return;
    }
    e.preventDefault();
    const px = (e.deltaY || e.deltaX) * [1, 33, 400][e.deltaMode]; // Shift makes it sideways in most browsers
    const notches = Math.max(-5, Math.min(5, -px / 100)) * (e.shiftKey ? 0.1 : 1);
    if (!slider.dispatchEvent(new CustomEvent('slide', { detail: notches, cancelable: true }))) return;
    slider.value = Number(slider.value) + (notches * (slider.max - slider.min)) / 50;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, { capture: true, passive: false });
}
