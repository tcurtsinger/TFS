import { beforeEach, describe, expect, it } from 'vitest';
import {
  BIND_IDS, DEFAULT_KEYS, bindKey, bindOf, clearKey, isReserved, keyLabel, keys, normalizeCode, resetKeys, sanitizeKeys,
} from './keyBindings';

describe('default keys', () => {
  it('bind every action, with no key twice and none reserved', () => {
    const all = BIND_IDS.flatMap((id) => DEFAULT_KEYS[id]);
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter(isReserved)).toEqual([]);
    for (const id of BIND_IDS) expect(DEFAULT_KEYS[id].length).toBeGreaterThan(0);
  });
});

describe('sanitizeKeys', () => {
  it('gives the defaults for nothing stored', () => {
    expect(sanitizeKeys(null)).toEqual(DEFAULT_KEYS);
    expect(sanitizeKeys('junk')).toEqual(DEFAULT_KEYS);
  });

  it("keeps the player's keys, drops reserved, duplicate and extra ones, and keeps a cleared bind empty", () => {
    const k = sanitizeKeys({
      map: ['KeyW', 'Escape', 'KeyN', 'KeyB'],
      camera: [],
      photo: ['KeyW', 7, 'NumpadAdd'],
      nonsense: ['KeyZ'],
    });
    expect(k.map).toEqual(['KeyW', 'KeyN']);
    expect(k.camera).toEqual([]);
    // W went to the map first; the number pad's + counts as =.
    expect(k.photo).toEqual(['Equal']);
    // Binds not stored get their defaults, less keys the player has used elsewhere.
    expect(k.pitchForward).toEqual(['ArrowUp']);
    expect(k.throttleUp).toEqual(['KeyR']);
    expect(k.rollLeft).toEqual(['KeyA', 'ArrowLeft']);
  });
});

describe('bindKey', () => {
  beforeEach(() => resetKeys());

  it('replaces a key, and moves one from another bind', () => {
    expect(bindKey('throttleUp', 1, 'KeyP')).toBe('pause');
    expect(keys.throttleUp).toEqual(['KeyR', 'KeyP']);
    expect(keys.pause).toEqual([]);
    expect(bindOf('KeyP')).toBe('throttleUp');
  });

  it('adds a second key in the empty slot', () => {
    expect(bindKey('camera', 1, 'KeyV')).toBeNull();
    expect(keys.camera).toEqual(['KeyC', 'KeyV']);
  });

  it("swaps a bind's own two keys", () => {
    bindKey('pitchForward', 0, 'ArrowUp');
    expect(keys.pitchForward).toEqual(['ArrowUp', 'KeyW']);
  });

  it('refuses reserved keys and slots past the second', () => {
    expect(bindKey('map', 0, 'Escape')).toBeNull();
    expect(bindKey('map', 0, 'ShiftLeft')).toBeNull();
    expect(bindKey('map', 2, 'KeyN')).toBeNull();
    expect(keys.map).toEqual(['KeyM']);
    expect(bindOf('KeyN')).toBeNull();
  });

  it('clears a slot, and resets to the defaults', () => {
    clearKey('pitchForward', 0);
    expect(keys.pitchForward).toEqual(['ArrowUp']);
    resetKeys();
    expect(keys).toEqual(DEFAULT_KEYS);
  });
});

describe('keys and labels', () => {
  it('treats the number pad + and − as the main ones', () => {
    expect(normalizeCode('NumpadAdd')).toBe('Equal');
    expect(normalizeCode('NumpadSubtract')).toBe('Minus');
    expect(normalizeCode('KeyQ')).toBe('KeyQ');
  });

  it('labels keys for the screen', () => {
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('Digit7')).toBe('7');
    expect(keyLabel('Numpad5')).toBe('Num 5');
    expect(keyLabel('ArrowLeft')).toBe('←');
    expect(keyLabel('Backspace')).toBe('⌫');
    expect(keyLabel('Minus')).toBe('−');
    expect(keyLabel('PageUp')).toBe('PgUp');
  });
});
