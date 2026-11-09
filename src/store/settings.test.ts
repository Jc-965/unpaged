import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db.ts';
import {
  DEFAULT_SETTINGS,
  clearBookOverrides,
  flushSettings,
  loadSettings,
  resetSettingsForTests,
  resolveSettings,
  setSettingsBook,
  themeColors,
  updateSettings,
} from './settings.ts';

describe('settings store', () => {
  beforeEach(async () => {
    resetSettingsForTests();
    await db.delete();
    await db.open();
  });

  it('layers defaults, global, and book', async () => {
    await loadSettings();
    expect(resolveSettings()).toEqual(DEFAULT_SETTINGS);
    updateSettings({ fontSize: 20 });
    await setSettingsBook('b1');
    updateSettings({ fontSize: 24, lineHeight: 2 }, 'book');
    expect(resolveSettings().fontSize).toBe(24);
    expect(resolveSettings().lineHeight).toBe(2);
    clearBookOverrides(['fontSize']);
    expect(resolveSettings().fontSize).toBe(20);
    expect(resolveSettings().lineHeight).toBe(2);
    await setSettingsBook(undefined);
    expect(resolveSettings().fontSize).toBe(20);
    expect(resolveSettings().lineHeight).toBe(DEFAULT_SETTINGS.lineHeight);
  });

  it('persists debounced and reloads, ignoring unknown or mistyped keys', async () => {
    await loadSettings();
    updateSettings({ fontFamily: 'Georgia, serif' });
    await setSettingsBook('b2');
    updateSettings({ theme: 'dark' }, 'book');
    await flushSettings();
    await db.settings.put({ key: 'global', value: { fontFamily: 'Georgia, serif', fontSize: 'big', bogus: 1 } });
    resetSettingsForTests();
    await loadSettings();
    await setSettingsBook('b2');
    const s = resolveSettings();
    expect(s.fontFamily).toBe('Georgia, serif');
    expect(s.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
    expect(s.theme).toBe('dark');
    expect('bogus' in s).toBe(false);
  });

  it('derives theme colors', () => {
    expect(themeColors({ ...DEFAULT_SETTINGS, theme: 'dark' }).scheme).toBe('dark');
    expect(themeColors({ ...DEFAULT_SETTINGS, theme: 'custom', customBackground: '#000000', customText: '#ffffff' }).scheme).toBe('dark');
    expect(themeColors({ ...DEFAULT_SETTINGS, theme: 'custom', customBackground: '#ffffff', customText: '#000000' }).muted).toMatch(/^#[0-9a-f]{6}$/);
  });
});
