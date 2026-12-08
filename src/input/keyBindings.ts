/**
 * Keyboard bindings, changed on the pause screen's Keys tab and kept in localStorage between visits.
 * Each bind has up to two keys, by KeyboardEvent.code: the key's place on the keyboard, so a bind
 * doesn't move when the layout changes; labels come from the real layout where the browser tells us.
 *
 * Some keys keep a fixed job and can't be bound: Esc always pauses, Shift goes faster and Enter or
 * Space saves a picture in photo mode; Tab, the modifiers and the F keys stay the browser's.
 */

export const BIND_IDS = [
  'pitchForward', 'pitchBack', 'rollLeft', 'rollRight', 'rudderLeft', 'rudderRight',
  'throttleUp', 'throttleDown', 'trimDown', 'trimUp', 'camera', 'map', 'photo', 'pause', 'reset',
] as const;
export type BindId = (typeof BIND_IDS)[number];

/** Keys per bind. */
export const SLOTS = 2;

/** pitchForward is stick forward: nose down, unless pitch is inverted in the settings. */
export const DEFAULT_KEYS: Readonly<Record<BindId, readonly string[]>> = {
  pitchForward: ['KeyW', 'ArrowUp'],
  pitchBack: ['KeyS', 'ArrowDown'],
  rollLeft: ['KeyA', 'ArrowLeft'],
  rollRight: ['KeyD', 'ArrowRight'],
  rudderLeft: ['KeyQ'],
  rudderRight: ['KeyE'],
  throttleUp: ['KeyR', 'Equal'],
  throttleDown: ['KeyF', 'Minus'],
  trimDown: ['KeyT'],
  trimUp: ['KeyG'],
  camera: ['KeyC'],
  map: ['KeyM'],
  photo: ['KeyH'],
  pause: ['KeyP'],
  reset: ['Backspace'],
};

/** Keys that work as another: the number pad's + and − and Enter. */
const ALIAS: Record<string, string> = { NumpadAdd: 'Equal', NumpadSubtract: 'Minus', NumpadEnter: 'Enter' };
export const normalizeCode = (code: string): string => ALIAS[code] ?? code;

const RESERVED = /^(|Unidentified|Escape|Tab|Enter|Space|Delete|CapsLock|ContextMenu|Fn|FnLock|(Shift|Control|Alt|Meta|OS)(Left|Right)?|F\d{1,2})$/;
/** Keys that can't be bound (see the top). Delete clears a key on the Keys tab. */
export const isReserved = (code: string): boolean => RESERVED.test(code);

const KEY = 'tfs.keys.v1';

/**
 * Bindings from a stored value: known binds only, each a list of up to SLOTS bindable keys, and no
 * key in two binds (the first bind in BIND_IDS order keeps it). A bind missing from the store gets
 * its default keys, less any already taken; an empty list stays empty (the player cleared it).
 */
export function sanitizeKeys(raw: unknown): Record<BindId, string[]> {
  const stored = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const taken = new Set<string>();
  const out = {} as Record<BindId, string[]>;
  // Stored binds first, so a new bind's default can't take a key the player chose.
  for (const id of BIND_IDS) {
    const v = stored[id];
    if (!Array.isArray(v)) continue;
    out[id] = [];
    for (const c of v) {
      if (typeof c !== 'string') continue;
      const code = normalizeCode(c);
      if (isReserved(code) || taken.has(code) || out[id].length >= SLOTS) continue;
      out[id].push(code);
      taken.add(code);
    }
  }
  for (const id of BIND_IDS) {
    if (out[id]) continue;
    out[id] = DEFAULT_KEYS[id].filter((c) => !taken.has(c));
    for (const c of out[id]) taken.add(c);
  }
  return out;
}

function load(): Record<BindId, string[]> {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) return sanitizeKeys(JSON.parse(raw));
  } catch {
    // storage blocked or corrupt: the defaults
  }
  return sanitizeKeys({});
}

/** The bindings now. Change them with bindKey/clearKey/resetKeys, then saveKeys(). */
export const keys: Record<BindId, string[]> = load();

/** The bind a key belongs to, or null. */
export function bindOf(code: string): BindId | null {
  const c = normalizeCode(code);
  for (const id of BIND_IDS) if (keys[id].includes(c)) return id;
  return null;
}

/**
 * Put `code` in `slot` of bind `id` (slot past the end adds it). A key already in another bind
 * moves here; its old bind is returned so the screen can say so. Within one bind the two keys swap.
 */
export function bindKey(id: BindId, slot: number, code: string): BindId | null {
  const c = normalizeCode(code);
  if (isReserved(c) || slot < 0 || slot >= SLOTS) return null;
  const list = keys[id];
  const here = list.indexOf(c);
  if (here >= 0) {
    if (slot < list.length && slot !== here) [list[here], list[slot]] = [list[slot], list[here]];
    return null;
  }
  let from: BindId | null = null;
  for (const other of BIND_IDS) {
    const i = keys[other].indexOf(c);
    if (i >= 0) {
      keys[other].splice(i, 1);
      from = other;
    }
  }
  if (slot < list.length) list[slot] = c;
  else if (list.length < SLOTS) list.push(c);
  return from;
}

/** Take the key out of `slot` of bind `id`. */
export function clearKey(id: BindId, slot: number): void {
  keys[id].splice(slot, 1);
}

/** Back to the default keys. */
export function resetKeys(): void {
  const d = sanitizeKeys({});
  for (const id of BIND_IDS) keys[id] = d[id];
}

const listeners = new Set<() => void>();

/** Be told when the bindings (or the key labels) change. Returns an unsubscribe. */
export function onKeysChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Store the bindings and tell listeners. Call after changing them. */
export function saveKeys(): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(keys));
  } catch {
    // storage blocked: the bindings last for this visit only
  }
  for (const fn of listeners) fn();
}

const NAMED: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backspace: '⌫', Escape: 'Esc', Space: 'Space',
  Enter: 'Enter', Equal: '=', Minus: '−', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'",
  Backquote: '`', Backslash: '\\', IntlBackslash: '\\', Comma: ',', Period: '.', Slash: '/', PageUp: 'PgUp',
  PageDown: 'PgDn', Home: 'Home', End: 'End', Insert: 'Ins', NumpadMultiply: 'Num *', NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
};

/** The keyboard's own labels by code (Chrome and Edge tell us), so an AZERTY KeyW shows as Z. */
let layout: ReadonlyMap<string, string> | null = null;

/** Ask the browser for the keyboard layout's labels; listeners hear when they arrive. */
export async function loadKeyboardLayout(): Promise<void> {
  const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> } }).keyboard;
  try {
    if (!kb?.getLayoutMap) return;
    layout = await kb.getLayoutMap();
    for (const fn of listeners) fn();
  } catch {
    // not allowed here (e.g. in a frame): the QWERTY names
  }
}

/** A key's label for the screen: "W", "↑", "⌫", "Num 5". */
export function keyLabel(code: string): string {
  const real = /^(Key[A-Z]|Digit\d|Minus|Equal|Bracket|Semicolon|Quote|Backquote|Backslash|IntlBackslash|Comma|Period|Slash)/.test(code)
    ? layout?.get(code)
    : undefined;
  if (real && real.trim()) return real.length === 1 ? real.toUpperCase() : real;
  if (NAMED[code]) return NAMED[code];
  const m = /^(?:Key([A-Z])|Digit(\d)|Numpad(\d))$/.exec(code);
  if (m) return m[1] ?? m[2] ?? `Num ${m[3]}`;
  return code;
}

/** The first key of a bind as a label, or "–" when it has none (for hints). */
export function firstKey(id: BindId): string {
  const c = keys[id][0];
  return c ? keyLabel(c) : '–';
}
