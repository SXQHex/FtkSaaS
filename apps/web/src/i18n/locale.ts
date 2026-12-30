export interface LocaleTree {
  [key: string]: string | LocaleTree;
}

// Preserve the existing common namespace without allowing either owner to override a key.
export function mergeLocale<Local extends LocaleTree, Shared extends LocaleTree>(
  local: Local,
  shared: Shared,
  path = "",
): Local & Shared {
  const entries = Object.entries(local).map(([key, value]): [string, string | LocaleTree] => {
    if (!Object.hasOwn(shared, key)) return [key, value];
    const other = shared[key];
    const name = path + key;
    if (typeof value === "string" || typeof other === "string")
      throw Error("DUPLICATE_LOCALE_KEY: " + name);
    return [key, mergeLocale(value, other, name + ".")];
  });
  for (const [key, value] of Object.entries(shared)) {
    if (!Object.hasOwn(local, key)) entries.push([key, value]);
  }
  // Intersecting the types is sound: the two sources have no overlapping leaves.
  return Object.fromEntries(entries) as Local & Shared;
}

// Extraction may add frontend keys, but it must never rewrite or remove a shared key.
export function frontendLocale(combined: LocaleTree, shared: LocaleTree, path = ""): LocaleTree {
  for (const key of Object.keys(shared)) {
    if (!Object.hasOwn(combined, key)) throw Error("MISSING_SHARED_LOCALE_KEY: " + path + key);
  }
  const entries: [string, string | LocaleTree][] = [];
  for (const [key, value] of Object.entries(combined)) {
    if (!Object.hasOwn(shared, key)) {
      entries.push([key, value]);
      continue;
    }
    const other = shared[key];
    const name = path + key;
    if (typeof other === "string") {
      if (value !== other) throw Error("CHANGED_SHARED_LOCALE_KEY: " + name);
      continue;
    }
    if (typeof value === "string") throw Error("CHANGED_SHARED_LOCALE_KEY: " + name);
    const children = frontendLocale(value, other, name + ".");
    if (Object.keys(children).length) entries.push([key, children]);
  }
  return Object.fromEntries(entries);
}
