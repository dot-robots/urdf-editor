// What this version has that main doesn't, and the other way round: from changes.md, which each has its own copy of.

/** [{ group, items }] of a changes.md */
export function readChanges(text) {
  const groups = [];
  for (const line of text.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const [, group, item] = line.match(/^(?:##\s+(.+?)|-\s+(.+?))\s*$/) || [];
    if (group) groups.push({ group, items: [] });
    else if (item && groups.length) groups.at(-1).items.push(item);
  }
  return groups;
}

/** The items that aren't in `others`, in their groups. */
export function notIn(groups, others) {
  const there = new Set(others.flatMap((g) => g.items));
  return groups.map(({ group, items }) => ({ group, items: items.filter((i) => !there.has(i)) })).filter((g) => g.items.length);
}
