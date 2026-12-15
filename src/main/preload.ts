// Disable no-unused-vars, broken for spread args
/* eslint no-unused-vars: off */
import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';
import { isProvider } from '../recipeAssistant';
import type { ImageBalanceResult, NaiAuthResult } from '../naiAuth';
import type { DirectorReply, DirectorRequest } from '../directorTools';
import type { ConversionClient } from '../imageConversion';
import type { CutRequest, CutResult, Provider } from '../recipeAssistant';
import type { CatalogReply, MonthRow } from '../vibeProfiles';
import type { CompatibleConnection } from '../vibeConnection';
import type { ReviewClient } from '../vibeReview';
import type { GenerationClient } from '../workspaceGeneration';
import type { ProjectClient } from '../workspaceProject';
import type { LibraryClient } from '../promptLibrary';
import type { UpdateClient } from '../studioUpdates';
import type { StudioMcpActivity, StudioMcpCheck, StudioMcpSettings } from './studioMcp';
import type { NetworkMode, NetworkModeResult } from '../networkMode';

export type Channels =
  | 'write-file'
  | 'read-file'
  | 'delete-file'
  | 'image-gen'
  | 'inpaint-image'
  | 'list-files'
  | 'prompt'
  | 'login'
  | 'rename-file'
  | 'rename-dir'
  | 'write-data-file'
  | 'read-data-file'
  | 'copy-file'
  | 'close'
  | 'show-file'
  | 'zip-files'
  | 'get-version'
  | 'open-web-page'
  | 'search-tags'
  | 'get-config'
  | 'set-config'
  | 'trash-file'
  | 'delete-dir'
  | 'spawn-local-ai'
  | 'is-local-ai-running'
  | 'resize-image'
  | 'exist-file'
  | 'open-image-editor'
  | 'watch-image'
  | 'unwatch-image'
  | 'load-model'
  | 'extract-zip'
  | 'download'
  | 'remove-bg'
  | 'select-dir'
  | 'unzip-files'
  | 'select-file'
  | 'copy-image-to-clipboard'
  | 'lookup-tag';

function providerAuth(
  provider: Provider,
  operation: 'status' | 'set' | 'clear',
  ...args: unknown[]
) {
  if (!isProvider(provider) || provider === 'compatible')
    return Promise.resolve({
      ok: false as const,
      code: 'INVALID_INPUT' as const,
    });
  return ipcRenderer.invoke(`${provider}-auth-${operation}`, ...args);
}
const updates: UpdateClient = {
  transfer: (action) => ipcRenderer.invoke('studio-updates', 'transfer', action),
  status: () => ipcRenderer.invoke('studio-updates', 'status'),
  check: (trigger) => ipcRenderer.invoke('studio-updates', 'check', trigger),
  setAutomatic: (enabled) => ipcRenderer.invoke('studio-updates', 'automatic', enabled),
  open: (target) => ipcRenderer.invoke('studio-updates', 'open', target),
};
const electronHandler = {
  updates,
  studioMcp: {
    supported: process.platform === 'win32' || process.platform === 'linux',
    settings: (enabled?: boolean): Promise<StudioMcpSettings> =>
      ipcRenderer.invoke('studio-mcp-settings', enabled),
    check: (): Promise<StudioMcpCheck> => ipcRenderer.invoke('studio-mcp-check'),
    onActivity: (handle: (activity: StudioMcpActivity) => void) => {
      const listener = (_event: IpcRendererEvent, activity: StudioMcpActivity) => handle(activity);
      ipcRenderer.on('studio-mcp-activity', listener);
      return () => { ipcRenderer.removeListener('studio-mcp-activity', listener); };
    },
    onCommand: (handle: (command: { name: string; session: string; args: Record<string, unknown> }) => Promise<unknown>) => {
      const listener = async (_event: IpcRendererEvent, command: Parameters<typeof handle>[0] & { id: string }) => {
        let reply;
        try { reply = await handle(command); }
        catch (error) { reply = { error: error instanceof Error ? error.message : 'Workspace operation failed' }; }
        await ipcRenderer.invoke('studio-mcp-reply', command.id, reply);
      };
      ipcRenderer.on('studio-mcp-command', listener);
      return () => { ipcRenderer.removeListener('studio-mcp-command', listener); };
    },
  },
  imageConversion: {
    folder: () => ipcRenderer.invoke('workspace-convert-folder'),
    convert: (token, source, options) =>
      ipcRenderer.invoke('workspace-convert-image', token, source, options),
  } satisfies ConversionClient,
  providerKeys: {
    status: (provider: Provider, connection?: CompatibleConnection): Promise<NaiAuthResult> =>
      provider === 'compatible' ? ipcRenderer.invoke('vibe-compatible-key', connection, 'status') : providerAuth(provider, 'status'),
    set: (
      provider: Provider,
      key: string,
      remember: boolean,
      connection?: CompatibleConnection,
    ): Promise<NaiAuthResult> => provider === 'compatible'
      ? ipcRenderer.invoke('vibe-compatible-key', connection, 'set', key, remember)
      : providerAuth(provider, 'set', key, remember),
    clear: (provider: Provider, connection?: CompatibleConnection): Promise<NaiAuthResult> =>
      provider === 'compatible' ? ipcRenderer.invoke('vibe-compatible-key', connection, 'clear') : providerAuth(provider, 'clear'),
  },
  recipeAssistant: {
    models: (provider: Provider, refresh: boolean, connection?: CompatibleConnection): Promise<CatalogReply> =>
      ipcRenderer.invoke('vibe-models', provider, refresh, connection),
    months: (): Promise<{ rows: MonthRow[]; saved: boolean } | undefined> =>
      ipcRenderer.invoke('vibe-months'),
    review: {
      prepare: (id, input, files) => ipcRenderer.invoke('vibe-review-prepare', id, input, files),
      send: (ticket, files) => ipcRenderer.invoke('vibe-review-send', ticket, files),
      cancel: (id) => ipcRenderer.invoke('vibe-review-cancel', id),
    } satisfies ReviewClient,
    status: (): Promise<NaiAuthResult> =>
      ipcRenderer.invoke('gemini-auth-status'),
    setKey: (key: string, remember: boolean): Promise<NaiAuthResult> =>
      ipcRenderer.invoke('gemini-auth-set', key, remember),
    clear: (): Promise<NaiAuthResult> =>
      ipcRenderer.invoke('gemini-auth-clear'),
    suggest: (request: CutRequest, requestId?: string): Promise<CutResult> =>
      ipcRenderer.invoke('gemini-suggest-cuts', request, requestId),
    cancel: (requestId: string): Promise<boolean> =>
      ipcRenderer.invoke('vibe-cancel-cuts', requestId),
  },
  promptLibrary: {
    read: () => ipcRenderer.invoke('prompt-library-read'),
    save: (revision, content, id) =>
      ipcRenderer.invoke('prompt-library-save', revision, content, id),
    setDeleted: (revision, id, deleted) =>
      ipcRenderer.invoke('prompt-library-deleted', revision, id, deleted),
    remove: (revision, id, source) =>
      ipcRenderer.invoke('prompt-library-remove', revision, id, source),
  } satisfies LibraryClient,
  networkMode: {
    status: (): Promise<NetworkModeResult> =>
      ipcRenderer.invoke('network-mode-status'),
    set: (mode: NetworkMode): Promise<NetworkModeResult> =>
      ipcRenderer.invoke('network-mode-set', mode),
    reset: (): Promise<NetworkModeResult> =>
      ipcRenderer.invoke('network-mode-reset'),
    restart: (): Promise<NetworkModeResult> =>
      ipcRenderer.invoke('network-mode-restart'),
  },
  directorTools: {
    transform: (input: DirectorRequest): Promise<DirectorReply> =>
      ipcRenderer.invoke('nai-director-transform', input),
    cancel: (requestId: string): Promise<boolean> =>
      ipcRenderer.invoke('nai-director-cancel', requestId),
  },
  naiAuth: {
    balance: (): Promise<ImageBalanceResult> => ipcRenderer.invoke('nai-image-balance'),
    status: (): Promise<NaiAuthResult> => ipcRenderer.invoke('nai-auth-status'),
    setToken: (token: string, remember: boolean): Promise<NaiAuthResult> =>
      ipcRenderer.invoke('nai-auth-set', token, remember),
    clear: (): Promise<NaiAuthResult> => ipcRenderer.invoke('nai-auth-clear'),
    check: (): Promise<NaiAuthResult> => ipcRenderer.invoke('nai-auth-check'),
  },
  projectLifecycle: {
    onCloseRequested: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on('workspace-close-request', listener);
      return () => {
        ipcRenderer.removeListener('workspace-close-request', listener);
      };
    },
    finishClose: (): Promise<boolean> =>
      ipcRenderer.invoke('workspace-close-finish'),
    cancelClose: (): Promise<boolean> =>
      ipcRenderer.invoke('workspace-close-cancel'),
  },
  generation: {
    importReference: (id, revision, png, purpose, referenceTarget) =>
      ipcRenderer.invoke(
        'workspace-generation-import-reference',
        id,
        revision,
        png,
        purpose,
        referenceTarget,
      ),
    referenceImage: (id, sceneId, purpose, referenceId) =>
      ipcRenderer.invoke(
        'workspace-generation-reference-image',
        id,
        sceneId,
        purpose,
        referenceId,
      ),
    status: () => ipcRenderer.invoke('workspace-generation-status'),
    prepare: (id, revision, sceneId, resultInpaint) =>
      ipcRenderer.invoke('workspace-generation-prepare', id, revision, sceneId, resultInpaint),
    run: (ticket, confirmed) =>
      ipcRenderer.invoke('workspace-generation-run', ticket, confirmed),
    prepareQueue: (id, revision, sceneIds, repeats, interval, sweep) =>
      ipcRenderer.invoke(
        'workspace-generation-prepare-queue',
        id,
        revision,
        sceneIds,
        repeats,
        interval,
        sweep,
      ),
    prepareRemaining: (queueId, id, revision, interval, failedId) =>
      ipcRenderer.invoke(
        'workspace-generation-prepare-remaining',
        queueId,
        id,
        revision,
        interval,
        failedId,
      ),
    runQueue: (ticket, confirmed) =>
      ipcRenderer.invoke('workspace-generation-run-queue', ticket, confirmed),
    excludePendingScene: (queueId, sceneId, confirmed) =>
      ipcRenderer.invoke(
        'workspace-generation-exclude-scene',
        queueId,
        sceneId,
        confirmed,
      ),
    clearQueue: () => ipcRenderer.invoke('workspace-generation-clear-queue'),
    queueStatus: (revision) =>
      ipcRenderer.invoke('workspace-generation-queue-status', revision),
    cancel: (queueTicket) => ipcRenderer.invoke('workspace-generation-cancel', queueTicket),
    retrySave: (asNewProject) =>
      ipcRenderer.invoke('workspace-generation-retry-save', asNewProject),
    discardPending: () => ipcRenderer.invoke('workspace-generation-discard'),
    image: (id, imageId, revision?: string) =>
      ipcRenderer.invoke('workspace-generation-image', id, imageId, revision),
  } satisfies GenerationClient,
  projects: {
    addEditedCuts: (...args) => ipcRenderer.invoke('workspace-project-add-edits', ...args),
    onBackupProgress: (callback) => {
      const listener = (_event: IpcRendererEvent, completed: number, total: number) => callback(completed, total);
      ipcRenderer.on('workspace-backup-progress', listener);
      return () => ipcRenderer.removeListener('workspace-backup-progress', listener);
    },
    backupWorkspace: (id, revision, recipes) =>
      ipcRenderer.invoke('workspace-backup-create', id, revision, recipes),
    inspectBackup: () => ipcRenderer.invoke('workspace-backup-inspect'),
    restoreBackup: (ticket) => ipcRenderer.invoke('workspace-backup-restore', ticket),
    vibeThreads: id => ipcRenderer.invoke('workspace-vibe-threads', id),
    changeVibeThreads: (id, revision, change) => ipcRenderer.invoke('workspace-vibe-change', id, revision, change),
    resultPicks: (id) =>
      ipcRenderer.invoke('workspace-project-result-picks', id),
    setResultPicks: (id, revision, ids, picked) =>
      ipcRenderer.invoke(
        'workspace-project-set-result-picks',
        id,
        revision,
        ids,
        picked,
      ),
    exportResults: (id, ids, options) =>
      ipcRenderer.invoke('workspace-project-export-results', id, ids, options),
    restartStorage: () =>
      ipcRenderer.invoke('workspace-project-restart-storage'),
    list: () => ipcRenderer.invoke('workspace-project-list'),
    listTrash: () => ipcRenderer.invoke('workspace-project-list-trash'),
    trashProject: (id) => ipcRenderer.invoke('workspace-project-trash', id),
    purgeProject: (id, confirmed) =>
      ipcRenderer.invoke('workspace-project-purge', id, confirmed),
    restoreProject: (id) => ipcRenderer.invoke('workspace-project-restore', id),
    emptyResultTrash: (id, revision, confirmed) =>
      ipcRenderer.invoke(
        'workspace-project-empty-result-trash',
        id,
        revision,
        confirmed,
      ),
    setImageDeleted: (id, revision, imageIds, deleted) =>
      ipcRenderer.invoke(
        'workspace-project-image-deleted',
        id,
        revision,
        imageIds,
        deleted,
      ),
    create: (content, referenceSourceId) =>
      ipcRenderer.invoke(
        'workspace-project-create',
        content,
        referenceSourceId,
      ),
    open: (id) => ipcRenderer.invoke('workspace-project-open', id),
    save: (id, revision, content) =>
      ipcRenderer.invoke('workspace-project-save', id, revision, content),
    copy: (id, revision, content) =>
      ipcRenderer.invoke('workspace-project-copy', id, revision, content),
    history: (id) => ipcRenderer.invoke('workspace-project-history', id),
    recover: (id, revision) =>
      ipcRenderer.invoke('workspace-project-recover', id, revision),
  } satisfies ProjectClient,
  runtime: {
    offline: process.argv.includes('--sdstudio-offline'),
    mockBackend: process.argv.includes('--sdstudio-mock-backend'),
  },
  ipcRenderer: {
    on(channel: string, func: (...args: any[]) => void | Promise<void>) {
      const subscription = (_event: IpcRendererEvent, ...args: unknown[]) =>
        func(...args);
      ipcRenderer.on(channel, subscription);

      return () => {
        ipcRenderer.removeListener(channel, subscription);
      };
    },
    once(channel: Channels, func: (...args: unknown[]) => void) {
      ipcRenderer.once(channel, (_event, ...args) => func(...args));
    },
    invoke(channel: Channels, ...args: unknown[]) {
      return ipcRenderer.invoke(channel, ...args);
    },
    onClose(func: () => void) {
      ipcRenderer.on('close', func);
    },
  },
};

contextBridge.exposeInMainWorld('electron', electronHandler);

export type ElectronHandler = typeof electronHandler;
