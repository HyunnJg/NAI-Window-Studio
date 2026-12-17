import { tx } from '../interfaceLanguage';
import path from 'path';

export function usesDevelopmentAssets(
  packaged: boolean,
  nodeEnv: string | undefined,
): boolean {
  return !packaged && nodeEnv === 'development';
}

export function resolvePreloadPath(directory: string, development: boolean) {
  return development
    ? path.join(directory, '../../.erb/dll/preload.js')
    : path.join(directory, 'preload.js');
}

interface ShutdownHooks {
  lockVibe: () => void;
  closeMcp?: () => void;
  cancelGeneration: () => void;
  stopTags: () => void;
  closeProjects: () => void;
  lockToken: () => void;
}

export function shutdownDesktop(hooks: ShutdownHooks): string[] {
  const failed: string[] = [];
  // will-quit runs synchronously. Finish every step before reporting any failures.
  for (const [name, cleanup] of Object.entries(hooks)) {
    try {
      cleanup?.();
    } catch {
      failed.push(name); // Do not expose paths, keys or exception text.
    }
  }
  return failed;
}

interface StartupHooks {
  ready: () => Promise<void>;
  initialize: () => Promise<void>;
  open: () => Promise<void>;
  logError: (error: unknown) => void;
  showError: (title: string, message: string) => void;
  quit: () => void;
}

export async function startDesktop(hooks: StartupHooks): Promise<void> {
  try {
    await hooks.ready();
    await hooks.initialize();
    await hooks.open();
  } catch (error) {
    try {
      hooks.logError(error);
    } catch {
      // A log-directory permission error must not hide the startup error dialog.
    }
    try {
      hooks.showError(
        tx('SDStudio 시작 실패'),
        tx('초기화에 실패했습니다.\n{0}', error instanceof Error ? error.message : String(error)),
      );
    } finally {
      hooks.quit();
    }
  }
}
