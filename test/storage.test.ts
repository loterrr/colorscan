import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { ColorScanStore, hasCompletedOnboarding, markOnboardingCompleted } from '../src/data/storage';
import { colorFromRgb } from '../src/domain/colorMath';

function uniqueDbName(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

describe('storage', () => {
  it('saves colors in reverse chronological order and persists across reopen', async () => {
    const dbName = uniqueDbName('order');
    const store1 = new ColorScanStore(dbName);
    await store1.saveColor(colorFromRgb(255, 0, 0), 1000);
    await store1.saveColor(colorFromRgb(0, 255, 0), 2000);
    await store1.saveColor(colorFromRgb(0, 0, 255), 2000);
    store1.close();

    const store2 = new ColorScanStore(dbName);
    const colors = await store2.listColors();
    expect(colors.map((c) => c.hex)).toEqual(['#0000FF', '#00FF00', '#FF0000']);
    store2.close();
  });

  it('prunes oldest colors past the 100-item cap and supports deletion', async () => {
    const store = new ColorScanStore(uniqueDbName('cap'));
    for (let i = 0; i < 105; i += 1) {
      await store.saveColor(colorFromRgb(i, 0, 0), 1000 + i);
    }
    const list = await store.listColors();
    expect(list).toHaveLength(100);
    expect(list[0].red).toBe(104);
    expect(list[99].red).toBe(5);

    await store.deleteColor(list[0].id);
    const afterDelete = await store.listColors();
    expect(afterDelete).toHaveLength(99);
    expect(afterDelete[0].red).toBe(103);
    store.close();
  });

  it('stores independent palette color snapshots in tap order', async () => {
    const store = new ColorScanStore(uniqueDbName('palettes'));
    const c1 = await store.saveColor(colorFromRgb(200, 90, 50), 1000);
    const c2 = await store.saveColor(colorFromRgb(58, 124, 165), 2000);

    const palette = await store.createPalette(
      'Studio',
      [
        { hex: c2.hex, red: c2.red, green: c2.green, blue: c2.blue },
        { hex: c1.hex, red: c1.red, green: c1.green, blue: c1.blue }
      ],
      3000
    );

    await store.deleteColor(c1.id);
    await store.deleteColor(c2.id);

    expect(await store.listColors()).toHaveLength(0);
    const palettes = await store.listPalettes();
    expect(palettes).toHaveLength(1);
    expect(palettes[0].colors.map((c) => c.hex)).toEqual(['#3A7CA5', '#C85A32']);

    await store.deletePalette(palette.id);
    expect(await store.listPalettes()).toHaveLength(0);
    store.close();
  });

  it('tracks onboarding completion safely via injected storage', () => {
    const map = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      }
    };
    expect(hasCompletedOnboarding(fakeStorage)).toBe(false);
    markOnboardingCompleted(fakeStorage);
    expect(hasCompletedOnboarding(fakeStorage)).toBe(true);
  });
});
