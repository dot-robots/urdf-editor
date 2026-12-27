// What someone is typing in a form stays until it's finished: a form that's drawn again in the meantime waits.
let field = null; // the box with something half-typed in it
const waiting = new Set();

/** Is something half-typed inside el? Then `again` is called once it's finished. */
export function typingIn(el, again) {
  if (!field?.isConnected || !el.contains(field)) return false;
  waiting.add(again);
  return true;
}

function finished() {
  field = null;
  // After the form has taken it over.
  setTimeout(() => {
    if (field) return;
    const all = [...waiting];
    waiting.clear();
    for (const again of all) again();
  });
}
const page = globalThis.document; // not there in the tests
page?.addEventListener('input', ({ target }) => target.matches('input[type=text]') && (field = target), true);
for (const type of ['change', 'focusout']) page?.addEventListener(type, ({ target }) => target === field && finished(), true);
page?.addEventListener('keydown', (e) => e.target === field && ['Enter', 'Escape'].includes(e.key) && finished(), true);
