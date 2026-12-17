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

function validChange(value: unknown): value is Change {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length === 1 && 'workspaceLanguage' in value)
    return (
      value.workspaceLanguage === readInterfaceLanguage(value.workspaceLanguage)
    );
  return (
    keys.length === 2 &&
    'workspaceTheme' in value &&
    'whiteMode' in value &&
    themes.some((theme) => theme === value.workspaceTheme) &&
    typeof value.whiteMode === 'boolean'
  );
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
    if (!trusted(event) || !validChange(change))
      throw Error('Invalid preference change');
    const save = pending.then(async () => {
      const next = { ...state, ...change };
      await fs.writeFile(file, JSON.stringify(next), 'utf8');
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
