// Short messages in the corner, optionally with one button (e.g. Undo).
import { $ } from './dom.js';

export function toast(message, error = false, action = null) {
  const el = document.createElement('div');
  el.className = `toast${error ? ' error' : ''}`;
  el.textContent = message;
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-action';
    b.textContent = action.label;
    b.addEventListener('click', () => {
      action.run();
      el.remove();
    });
    el.appendChild(b);
  }
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), error ? 6000 : action ? 5000 : 2800);
}
