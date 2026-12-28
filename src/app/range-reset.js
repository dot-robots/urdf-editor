// A small button beside a slider that's been moved, to put it back to where it was at first.

/** normal: the slider's value then. The button goes after `after`. @returns call it when the slider was moved by the page itself */
export function resettable(input, normal, after) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'range-reset';
  b.textContent = '↺';
  b.title = 'Back to the default';
  b.setAttribute('aria-label', `Back to the default: ${input.getAttribute('aria-label') || input.closest('.range-field, label')?.querySelector('span')?.textContent || ''}`);
  const show = () => b.classList.toggle('away', Math.abs(input.value - normal) > 1e-9);
  input.addEventListener('input', show);
  b.addEventListener('click', (e) => {
    e.preventDefault(); // it's in the slider's label
    input.focus({ preventScroll: true }); // the button goes away
    input.value = normal;
    for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
  });
  after.after(b);
  show();
  return show;
}
