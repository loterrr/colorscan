import type { ColorFormats } from '../domain/colorMath';

export interface SavedColorEntry {
  readonly id: number;
  readonly hex: string;
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly createdAt: number;
}

export interface PaletteColor {
  readonly hex: string;
  readonly red: number;
  readonly green: number;
  readonly blue: number;
}

export interface ColorPalette {
  readonly id: number;
  readonly name: string;
  readonly createdAt: number;
  readonly colors: readonly PaletteColor[];
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const DEFAULT_DB_NAME = 'colorscan-db';
const DB_VERSION = 1;
const STORE_COLORS = 'saved_colors';
const STORE_PALETTES = 'palettes';
const MAX_HISTORY_RECORDS = 100;
const ONBOARDING_KEY = 'colorscan.onboarding.done';

function requestPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function sortNewestFirst<T extends { id: number; createdAt: number }>(items: T[]): T[] {
  return items.sort((a, b) => (b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : b.id - a.id));
}

export class ColorScanStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly dbName: string = DEFAULT_DB_NAME) {}

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.dbName, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_COLORS)) {
          const colors = db.createObjectStore(STORE_COLORS, { keyPath: 'id', autoIncrement: true });
          colors.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_PALETTES)) {
          const palettes = db.createObjectStore(STORE_PALETTES, { keyPath: 'id', autoIncrement: true });
          palettes.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'));
    });
    return this.dbPromise;
  }

  close(): void {
    if (!this.dbPromise) return;
    const promise = this.dbPromise;
    this.dbPromise = null;
    void promise.then((db) => db.close()).catch(() => {});
  }

  async listColors(limit = MAX_HISTORY_RECORDS): Promise<SavedColorEntry[]> {
    const db = await this.open();
    const tx = db.transaction(STORE_COLORS, 'readonly');
    const all = (await requestPromise(tx.objectStore(STORE_COLORS).getAll())) as SavedColorEntry[];
    await transactionDone(tx);
    return sortNewestFirst(all).slice(0, limit);
  }

  async saveColor(formats: ColorFormats, createdAt = Date.now()): Promise<SavedColorEntry> {
    const db = await this.open();
    const tx = db.transaction(STORE_COLORS, 'readwrite');
    const store = tx.objectStore(STORE_COLORS);

    const record: Omit<SavedColorEntry, 'id'> = {
      hex: formats.hex,
      red: formats.rgb.red,
      green: formats.rgb.green,
      blue: formats.rgb.blue,
      createdAt
    };

    const id = Number(await requestPromise(store.add(record)));

    const all = (await requestPromise(store.getAll())) as SavedColorEntry[];
    if (all.length > MAX_HISTORY_RECORDS) {
      const sorted = sortNewestFirst(all);
      for (const stale of sorted.slice(MAX_HISTORY_RECORDS)) {
        store.delete(stale.id);
      }
    }

    await transactionDone(tx);
    return { id, ...record };
  }

  async deleteColor(id: number): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_COLORS, 'readwrite');
    tx.objectStore(STORE_COLORS).delete(id);
    await transactionDone(tx);
  }

  async listPalettes(): Promise<ColorPalette[]> {
    const db = await this.open();
    const tx = db.transaction(STORE_PALETTES, 'readonly');
    const all = (await requestPromise(tx.objectStore(STORE_PALETTES).getAll())) as ColorPalette[];
    await transactionDone(tx);
    return sortNewestFirst(all);
  }

  async createPalette(
    name: string,
    colors: readonly PaletteColor[],
    createdAt = Date.now()
  ): Promise<ColorPalette> {
    if (colors.length === 0) {
      throw new Error('Cannot create an empty palette.');
    }
    const db = await this.open();
    const tx = db.transaction(STORE_PALETTES, 'readwrite');
    const store = tx.objectStore(STORE_PALETTES);

    const record: Omit<ColorPalette, 'id'> = {
      name,
      createdAt,
      colors: colors.map((c) => ({ hex: c.hex, red: c.red, green: c.green, blue: c.blue }))
    };

    const id = Number(await requestPromise(store.add(record)));
    await transactionDone(tx);
    return { id, ...record };
  }

  async deletePalette(id: number): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_PALETTES, 'readwrite');
    tx.objectStore(STORE_PALETTES).delete(id);
    await transactionDone(tx);
  }
}

export function hasCompletedOnboarding(storage: KeyValueStorage = window.localStorage): boolean {
  try {
    return storage.getItem(ONBOARDING_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(storage: KeyValueStorage = window.localStorage): void {
  try {
    storage.setItem(ONBOARDING_KEY, '1');
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}
