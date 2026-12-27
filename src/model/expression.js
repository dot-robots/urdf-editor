// What's typed in a number box: a number, or a sum with units in it, such as "1/2 in + 3 mm" or "2 * (45 - 10)".

const D = Math.PI / 180;
// [how big in the URDF's units, { which dimension: its power }]: l length, a angle, m mass, t time
const LENGTH = { l: 1 };
const FORCE = { m: 1, l: 1, t: -2 };
const UNITS = {
  m: [1, LENGTH], cm: [0.01, LENGTH], mm: [0.001, LENGTH], um: [1e-6, LENGTH], 'µm': [1e-6, LENGTH], km: [1000, LENGTH],
  in: [0.0254, LENGTH], inch: [0.0254, LENGTH], inches: [0.0254, LENGTH], '"': [0.0254, LENGTH], ft: [0.3048, LENGTH], foot: [0.3048, LENGTH], feet: [0.3048, LENGTH], "'": [0.3048, LENGTH],
  '°': [D, { a: 1 }], deg: [D, { a: 1 }], degree: [D, { a: 1 }], degrees: [D, { a: 1 }], rad: [1, { a: 1 }], radian: [1, { a: 1 }], radians: [1, { a: 1 }], rev: [2 * Math.PI, { a: 1 }],
  kg: [1, { m: 1 }], g: [0.001, { m: 1 }], mg: [1e-6, { m: 1 }], lb: [0.45359237, { m: 1 }], lbs: [0.45359237, { m: 1 }], oz: [0.028349523125, { m: 1 }], ozs: [0.028349523125, { m: 1 }],
  N: [1, FORCE], kgf: [9.80665, FORCE], lbf: [4.4482216152605, FORCE], Nm: [1, { m: 1, l: 2, t: -2 }],
  s: [1, { t: 1 }], sec: [1, { t: 1 }], min: [60, { t: 1 }], rpm: [Math.PI / 30, { a: 1, t: -1 }],
};
const unitNamed = (name) => (Object.hasOwn(UNITS, name) ? UNITS[name] : Object.entries(UNITS).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1]);

/** What each kind of number (unitOf in units.js) is, and what to call it. */
const KINDS = {
  length: [LENGTH, 'a length'], angle: [{ a: 1 }, 'an angle'], mass: [{ m: 1 }, 'a mass'], inertia: [{ m: 1, l: 2 }, 'an inertia'],
  force: [FORCE, 'a force'], torque: [{ m: 1, l: 2, t: -2 }, 'a torque'], speed: [{ l: 1, t: -1 }, 'a speed'], turning: [{ a: 1, t: -1 }, 'a turning speed'],
};
const same = (a, b) => ['l', 'a', 'm', 't'].every((k) => (a[k] || 0) === (b[k] || 0));
const bare = (q) => same(q.dim, {});
const times = (a, b, power = 1) => {
  const dim = {};
  for (const k of ['l', 'a', 'm', 't']) dim[k] = (a.dim[k] || 0) + power * (b.dim[k] || 0);
  return { v: a.v * b.v ** power, dim };
};

const TOKEN = /\s*(?:((?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?![\d.]))|([a-zµ]+|[°"'])|(\*\*|[-+*/^()²³,;]))/iy;
function tokens(text) {
  const out = [];
  TOKEN.lastIndex = 0;
  while (text.slice(TOKEN.lastIndex).trim()) {
    const from = TOKEN.lastIndex;
    const m = TOKEN.exec(text);
    if (!m) throw new Error(`"${text.trim()}" isn't a number or a sum.`);
    const at = m.index + m[0].search(/\S/);
    out.push({ number: m[1], word: m[2], sign: m[3], at, to: TOKEN.lastIndex, spaced: at > from, tight: /\S/.test(text[TOKEN.lastIndex] ?? ' ') });
  }
  return out;
}

/**
 * The numbers in a text, in the URDF's units: [{ value, text }].
 * kind: what they are; without one, units aren't allowed. size: how big the unit is of a number that has none.
 * several: there can be more, with spaces or commas between them. Then " -2" is a new number, and " - 2" and "-2" go on with the last.
 * Throws an Error that says what's wrong.
 */
export function evaluate(typed, kind, size, several = false) {
  if (typed.length > 300) throw new Error('That is too long for a number.');
  let text = typed.replace(/[×·⋅]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/μ/g, 'µ').replace(/π/g, 'pi');
  if (!several) text = text.replace(/(\d),(?=\d)/g, '$1.');
  const list = tokens(text);
  const wrong = () => new Error(`"${typed.trim()}" isn't a number or a sum.`);
  const [target, name] = KINDS[kind] || [{}, 'a number without a unit'];
  let i = 0;
  let depth = 0;
  const is = (...signs) => signs.includes(list[i]?.sign);

  const power = () => { // after a unit or a value
    if (is('²', '³')) return list[i++].sign === '²' ? 2 : 3;
    if (!is('^', '**')) return 1;
    i++;
    const q = unary();
    if (!bare(q)) throw wrong();
    return q.v;
  };
  const raised = (q, n) => ({ v: q.v ** n, dim: Object.fromEntries(Object.entries(q.dim).map(([k, d]) => [k, d * n])) });
  const unit = () => {
    const found = unitNamed(list[i].word);
    if (!found) throw new Error(`"${list[i].word}" isn't a unit this knows.`);
    i++;
    return raised({ v: found[0], dim: found[1] }, power());
  };
  const primary = () => {
    const t = list[i];
    if (!t) throw wrong();
    if (is('(')) {
      i++;
      depth++;
      const q = sum();
      depth--;
      if (!is(')')) throw wrong();
      i++;
      return raised(q, power());
    }
    if (t.word && t.word.toLowerCase() !== 'pi') return unit();
    if (!t.number && !t.word) throw wrong();
    i++;
    const n = { v: t.number ? Number(t.number) : Math.PI, dim: {} };
    if (t.number && list[i]?.word?.toLowerCase() === 'pi') n.v *= list[i++] && Math.PI; // 2pi
    if (!list[i]?.word) return raised(n, power());
    const u = unit();
    return { ...times(n, u), n, u };
  };
  const unary = () => {
    if (!is('-', '+')) return primary();
    const minus = list[i++].sign === '-';
    const q = unary();
    return minus ? { ...q, v: -q.v, n: q.n && { ...q.n, v: -q.n.v } } : q;
  };
  const product = () => {
    let q = unary();
    while (is('*', '/')) {
      const over = list[i++].sign === '/';
      const r = unary();
      if (over && !r.v) throw new Error('That divides by 0.');
      // "1/2 in" is half an inch, not one over two inches.
      q = over && r.u && bare(q) ? times(times(q, r.n, -1), r.u) : times(q, r, over ? -1 : 1);
    }
    return q;
  };
  const own = (q) => (bare(q) ? { v: q.v * size, dim: target } : q);
  const nextStarts = () => several && !depth && list[i].spaced && list[i].tight;
  function sum() {
    let q = product();
    while (is('+', '-') && !nextStarts()) {
      const less = list[i++].sign === '-';
      let r = product();
      if (bare(q) !== bare(r)) [q, r] = [own(q), own(r)]; // "3 mm + 2": the 2 is in the unit that's shown
      if (!same(q.dim, r.dim)) throw new Error("Those can't be added: they are different kinds of units.");
      q = { v: less ? q.v - r.v : q.v + r.v, dim: q.dim };
    }
    return q;
  }

  const out = [];
  while (i < list.length) {
    const { at } = list[i];
    const q = own(sum());
    if (!same(q.dim, target)) throw new Error(`"${typed.trim()}" isn't ${name}.`);
    if (!Number.isFinite(q.v)) throw wrong();
    out.push({ value: q.v, text: text.slice(at, list[i - 1].to) });
    if (several && is(',', ';')) i++;
    else if (!several && i < list.length) throw wrong();
  }
  if (!out.length) throw wrong();
  return out;
}
