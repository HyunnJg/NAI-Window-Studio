import { randomUUID } from 'crypto';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { LibraryError } from '../../promptLibrary';
import { buildBackupResources } from '../../workspaceBackup';
import { ProjectError, projectCheck, projectHash, projectId } from '../../workspaceProject';
import type { ProjectSnapshot, ProjectReply } from '../../workspaceProject';
import type { SceneRecipe } from '../../renderer/generation/sceneRecipe';
import type { PromptLibraryStore } from '../prompts/promptLibraryStore';
import type { ProjectService } from './projectService';

export function registerWorkspaceBackup(
  ipc: Pick<IpcMain, 'handle'>,
  store: Pick<ProjectService, 'readManifest' | 'writeBackup' | 'readBackup' | 'restoreBackup'>,
  library: Pick<PromptLibraryStore, 'read' | 'importBackupPresets'>,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  mutate: <T>(action: () => Promise<T>) => Promise<T>,
  chooseFolder: (restore: boolean) => Promise<string | undefined>,
) {
  let inspected: {
    folder: string;
    revision: string;
    ticket: string;
    frame: IpcMainInvokeEvent['senderFrame'];
    presets: Awaited<ReturnType<ProjectService['readBackup']>>['resources']['presets'];
  } | undefined;
  let active = false;
  const checkFrame = (event: IpcMainInvokeEvent) => projectCheck(trusted(event), 'PROJECT_UNTRUSTED');
  function handle<T extends unknown[]>(
    channel: string,
    action: (event: IpcMainInvokeEvent, ...args: T) => Promise<unknown>,
  ) {
    ipc.handle(channel, async (event, ...args: T): Promise<ProjectReply<unknown>> => {
      try {
        checkFrame(event);
        projectCheck(!active, 'PROJECT_BUSY');
        active = true;
        try {
          const value = await action(event, ...args);
          checkFrame(event);
          return { ok: true, value };
        } finally {
          active = false;
        }
      } catch (error) {
        if (error instanceof LibraryError) {
          if (error.code === 'LIBRARY_CONFLICT') return { ok: false, code: 'PROJECT_BACKUP_PRESET_CONFLICT' };
          if (error.code === 'LIBRARY_LIMIT') return { ok: false, code: 'PROJECT_LIMIT' };
        }
        return { ok: false, code: error instanceof ProjectError ? error.code : 'PROJECT_IO' };
      }
    });
  }
  handle('workspace-backup-create', async (event, id: string, revision: string, recipes: SceneRecipe[]) => {
    projectId(id);
    projectHash(revision);
    const folder = await chooseFolder(false);
    if (!folder) return null;
    checkFrame(event);
    return mutate(async () => {
      const { project, revision: current } = await store.readManifest(id);
      projectCheck(current === revision, 'PROJECT_CONFLICT');
      const { entries } = await library.read();
      let resources;
      try {
        resources = buildBackupResources(recipes, entries, project);
      } catch (error) {
        if (error instanceof ProjectError && error.code === 'PROJECT_LIMIT') throw error;
        throw new ProjectError('PROJECT_BACKUP_DEPENDENCY');
      }
      checkFrame(event);
      return store.writeBackup(folder, id, revision, resources);
    });
  });
  handle('workspace-backup-inspect', async (event) => {
    inspected = undefined;
    const folder = await chooseFolder(true);
    if (!folder) return null;
    checkFrame(event);
    const { project, resources, revision } = await store.readBackup(folder);
    checkFrame(event);
    const ticket = randomUUID();
    inspected = { folder, revision, presets: resources.presets, frame: event.senderFrame, ticket };
    return { ticket, name: project.name, recipes: resources.recipes };
  });
  handle('workspace-backup-restore', async (event, ticket: string) => {
    const plan = inspected;
    projectCheck(plan && plan.frame === event.senderFrame && ticket === plan.ticket, 'PROJECT_CONFLICT');
    return mutate(async () => {
      let snapshot: ProjectSnapshot | undefined;
      await library.importBackupPresets(plan.presets, async () => {
        checkFrame(event);
        snapshot = await store.restoreBackup(plan.folder, plan.revision);
      });
      projectCheck(snapshot, 'PROJECT_IO');
      inspected = undefined;
      return snapshot;
    });
  });
}
