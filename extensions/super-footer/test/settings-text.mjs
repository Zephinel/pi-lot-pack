// A settings file written as the tests think of it, flat, in the file's own shape: what belongs to a
// preset goes into Balanced's changes, the preset in use when the file names none; the rest stays at the top.
const PROFILE = new Set(["rows", "hide", "priority", "fill", "palette", "effects", "rowGap", "padding", "fillColor", "join", "ends", "styles"]);

/**
 * The old levels as switches, for tests written with them: full is every effect; calm is the still rainbow; off none.
 */
export const effectsOf = (level) => ({
  full: { rainbow: true, flow: true, shimmer: true, breath: true, border: true },
  calm: { rainbow: true, flow: false, shimmer: false, breath: false, border: false },
  off: { rainbow: false, flow: false, shimmer: false, breath: false, border: false },
})[level] ?? level;

export function settingsText(flat) {
  const top = {};
  const changed = {};
  for (const [key, value] of Object.entries(flat)) {
    if (key === "effects") changed.effects = { ...changed.effects, ...effectsOf(value) };
    // The line under the input box is the effect Moving border.
    else if (key === "inputLine") changed.effects = { ...changed.effects, border: value };
    else (PROFILE.has(key) ? changed : top)[key] = value;
  }
  return JSON.stringify(Object.keys(changed).length ? { ...top, presets: { balanced: changed } } : top);
}

/** Why such a file is refused, when the reason is in what Balanced's changes hold. */
export const inBalanced = (why) => `in presets.balanced, ${why}`;
