import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import {
  readInterfaceLanguage,
  setInterfaceLanguage,
} from '../interfaceLanguage';
import type { InterfaceLanguage } from '../interfaceLanguage';

const themes = [
  'system',
  'dark',
  'light',
  'neutral',
  'blossom',
  'sky',
  'leaf',
] as const;
type Theme = (typeof themes)[number];

export interface Preferences {
  workspaceLanguage?: InterfaceLanguage;
  workspaceTheme?: Theme;
  whiteMode?: boolean;
}

type Change =
  | { workspaceLanguage: InterfaceLanguage }
  | { workspaceTheme: Theme; whiteMode: boolean };

export interface PreferenceClient {
  read(): Promise<Preferences>;
  save(change: Change): Promise<void>;
}

// Retain unrecognized settings on disk, including old V3 preferences.
type Config = Preferences & { saveLocation?: string };

export async function readConfig(file: string): Promise<Config> {
  try {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    if (saved && typeof saved === 'object' && !Array.isArray(saved))
      return saved;
  } catch {
    // A first launch or unreadable config uses the workspace defaults.
  }
  return {};
}

function parseChange(value: unknown): Change | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const keys = Object.keys(value);
  if (keys.length === 1 && keys[0] === 'workspaceLanguage') {
    const { workspaceLanguage } = value as Preferences;
    if (workspaceLanguage === readInterfaceLanguage(workspaceLanguage))
      return { workspaceLanguage };
  }
  if (
    keys.length === 2 &&
    keys.includes('workspaceTheme') &&
    keys.includes('whiteMode')
  ) {
    const { workspaceTheme, whiteMode } = value as Preferences;
    if (
      workspaceTheme &&
      themes.includes(workspaceTheme) &&
      typeof whiteMode === 'boolean'
    )
      return { workspaceTheme, whiteMode };
  }
  return undefined;
}

async function replaceConfig(file: string, next: Config) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(next), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
}

export function registerPreferences(
  ipc: IpcMain,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  file: string,
  initial: Config,
  search: (query: string) => unknown,
) {
  let state = initial;
  let pending = Promise.resolve();
  ipc.handle('workspace-preferences-read', (event) => {
    if (!trusted(event)) throw Error('Untrusted sender');
    const { workspaceLanguage, workspaceTheme, whiteMode } = state;
    return { workspaceLanguage, workspaceTheme, whiteMode };
  });
  ipc.handle('workspace-preferences-save', (event, change: unknown) => {
    const patch = trusted(event) && parseChange(change);
    if (!patch) throw Error('Invalid preference change');
    const save = pending.then(async () => {
      const next = { ...state, ...patch };
      await replaceConfig(file, next);
      state = next;
      setInterfaceLanguage(state.workspaceLanguage);
    });
    pending = save.catch(() => {});
    return save;
  });
  ipc.handle('workspace-search-tags', (event, query: unknown) => {
    if (!trusted(event) || typeof query !== 'string')
      throw Error('Invalid tag search');
    return search(query);
  });
}
