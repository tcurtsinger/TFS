import { afterEach, describe, expect, it, vi } from 'vitest';

/** The settings as loaded from this stored entry (settings.ts loads once, at import). */
async function loadFrom(stored: object | null) {
  const store = new Map<string, string>();
  if (stored) store.set('tfs.settings.v1', JSON.stringify(stored));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.resetModules();
  return { ...(await import('./settings')), store };
}

afterEach(() => vi.unstubAllGlobals());

describe('the Graphics setting', () => {
  it('is auto on a first visit', async () => {
    expect((await loadFrom(null)).settings.graphics).toBe('auto');
  });

  it('turns the old default, high, into auto, and keeps a low', async () => {
    expect((await loadFrom({ graphics: 'high', volume: 0.5 })).settings).toMatchObject({ graphics: 'auto', volume: 0.5 });
    expect((await loadFrom({ graphics: 'low' })).settings.graphics).toBe('low');
  });

  it('keeps high once picked with auto there to pick', async () => {
    const { settings, saveSettings, store } = await loadFrom(null);
    settings.graphics = 'high';
    saveSettings();
    const saved = JSON.parse(store.get('tfs.settings.v1')!);
    expect((await loadFrom(saved)).settings.graphics).toBe('high');
  });
});
