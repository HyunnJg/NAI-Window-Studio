/* eslint import/prefer-default-export: off */
import { Worker } from 'worker_threads';
import path from 'path';
import { ProjectError } from '../../workspaceProject';
import type { BackupProgressListener } from '../../workspaceProject';
import type { ProjectOperations } from './projectIpc';
import type { ProjectStore } from './projectStore';

// A single bounded queue in a dedicated Node worker keeps sync disk/hash work off Electron main.
export class ProjectService implements ProjectOperations {
  private worker?: Worker;

  private closed = false;

  private stopped = false;

  private restarting = false;

  private next = 1;

  private pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: ProjectError) => void }
  >();

  private readonly profile: string;

  private readonly entry: string;

  constructor(
    profile: string,
    entry = path.join(__dirname, 'projectWorker.js'),
    private readonly backupProgress?: BackupProgressListener,
  ) {
    this.profile = profile;
    this.entry = entry;
  }

  private call<
    K extends
      | 'writeBackup'
      | 'readBackup'
      | 'restoreBackup'
      | 'importReference'
      | 'referenceBytes'
      | 'referenceImage'
      | 'list'
      | 'listTrash'
      | 'trashProject'
      | 'restoreProject'
      | 'purgeProject'
      | 'emptyResultTrash'
      | 'resultPicks'
      | 'vibeThreads'
      | 'changeVibeThreads'
      | 'setResultPicks'
      | 'setImageDeleted'
      | 'create'
      | 'open'
      | 'save'
      | 'history'
      | 'recover'
      | 'copy'
      | 'addPNG'
      | 'addEditedCuts'
      | 'readPNG'
      | 'generationSnapshot'
      | 'readManifest'
      | 'image',
  >(
    operation: K,
    args: Parameters<ProjectStore[K]>,
  ): Promise<Awaited<ReturnType<ProjectStore[K]>>> {
    if (this.closed || this.stopped)
      return Promise.reject(new ProjectError('PROJECT_SERVICE_STOPPED'));
    if (this.restarting)
      return Promise.reject(new ProjectError('PROJECT_BUSY'));
    if (this.pending.size >= 16)
      return Promise.reject(new ProjectError('PROJECT_BUSY'));
    if (!this.worker) {
      try {
        this.worker = new Worker(this.entry, {
          workerData: { profile: this.profile },
          ...(this.entry.endsWith('.ts')
            ? {
                env: {
                  ...process.env,
                  TS_NODE_PROJECT: path.resolve(
                    __dirname,
                    '../../../tsconfig.json',
                  ),
                },
                execArgv: [
                  '-r',
                  path.resolve(
                    __dirname,
                    '../../../node_modules/ts-node/register/transpile-only.js',
                  ),
                ],
              }
            : { execArgv: [] }),
        });
      } catch {
        this.stopped = true;
        return Promise.reject(new ProjectError('PROJECT_SERVICE_STOPPED'));
      }
      const activeWorker = this.worker;
      this.worker.on('message', (r) => {
        if (r.type === 'backup-progress') {
          if (this.worker === activeWorker) this.backupProgress?.(r.completed, r.total);
          return;
        }
        const task = this.pending.get(r.id);
        if (!task) return;
        this.pending.delete(r.id);
        if (r.ok) task.resolve(r.value);
        else task.reject(new ProjectError(r.code));
      });
      const fail = () => {
        if (this.worker !== activeWorker) return;
        this.stopped = true;
        this.pending.forEach((t) =>
          t.reject(new ProjectError('PROJECT_SERVICE_STOPPED')),
        );
        this.pending.clear();
      };
      this.worker.on('error', fail);
      this.worker.on('exit', fail);
    }
    const id = this.next;
    this.next += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.worker!.postMessage({ id, operation, args });
      } catch {
        this.pending.delete(id);
        reject(new ProjectError('PROJECT_IO'));
      }
    });
  }

  list() {
    return this.call('list', []);
  }

  create(content: unknown, referenceSourceId?: string) {
    return this.call('create', [content, referenceSourceId]);
  }

  open(id: string) {
    return this.call('open', [id]);
  }

  save(id: string, revision: string, content: unknown) {
    return this.call('save', [id, revision, content]);
  }

  history(id: string) {
    return this.call('history', [id]);
  }

  recover(id: string, revision: string) {
    return this.call('recover', [id, revision]);
  }

  copy(id: string, revision: string, content: unknown) {
    return this.call('copy', [id, revision, content]);
  }

  // Main-only methods. No renderer endpoint accepts PNG bytes or a raw filesystem path.
  writeBackup(...args: Parameters<ProjectStore['writeBackup']>) {
    return this.call('writeBackup', args);
  }

  readBackup(...args: Parameters<ProjectStore['readBackup']>) {
    return this.call('readBackup', args);
  }

  restoreBackup(...args: Parameters<ProjectStore['restoreBackup']>) {
    return this.call('restoreBackup', args);
  }

  importReference(...args: Parameters<ProjectStore['importReference']>) {
    return this.call('importReference', args);
  }

  referenceBytes(...args: Parameters<ProjectStore['referenceBytes']>) {
    return this.call('referenceBytes', args);
  }

  referenceImage(...args: Parameters<ProjectStore['referenceImage']>) {
    return this.call('referenceImage', args);
  }

  listTrash() {
    return this.call('listTrash', []);
  }

  trashProject(id: string) {
    return this.call('trashProject', [id]);
  }

  purgeProject(id: string, confirmed: boolean) {
    return this.call('purgeProject', [id, confirmed]);
  }

  restoreProject(id: string) {
    return this.call('restoreProject', [id]);
  }

  emptyResultTrash(...args: Parameters<ProjectStore['emptyResultTrash']>) {
    return this.call('emptyResultTrash', args);
  }

  setImageDeleted(...args: Parameters<ProjectStore['setImageDeleted']>) {
    return this.call('setImageDeleted', args);
  }

  vibeThreads(id: string) {
    return this.call('vibeThreads', [id]);
  }

  changeVibeThreads(...args: Parameters<ProjectStore['changeVibeThreads']>) {
    return this.call('changeVibeThreads', args);
  }

  resultPicks(id: string) {
    return this.call('resultPicks', [id]);
  }

  setResultPicks(...args: Parameters<ProjectStore['setResultPicks']>) {
    return this.call('setResultPicks', args);
  }

  readManifest(id: string) {
    return this.call('readManifest', [id]);
  }

  image(id: string, imageId: string, revision?: string) {
    return this.call('image', [id, imageId, revision]);
  }

  generationSnapshot(...args: Parameters<ProjectStore['generationSnapshot']>) {
    return this.call('generationSnapshot', args);
  }

  addEditedCuts(...args: Parameters<ProjectStore['addEditedCuts']>) {
    return this.call('addEditedCuts', args);
  }
  addPNG(...args: Parameters<ProjectStore['addPNG']>) {
    return this.call('addPNG', args);
  }

  readPNG(...args: Parameters<ProjectStore['readPNG']>) {
    return this.call('readPNG', args);
  }

  hasPending() {
    return this.restarting || this.pending.size > 0;
  }

  async restartStorage(): Promise<void> {
    if (this.closed || !this.stopped) throw new ProjectError('PROJECT_INPUT');
    if (this.restarting) throw new ProjectError('PROJECT_BUSY');
    this.restarting = true;
    const previous = this.worker;
    this.worker = undefined; // Old exit/error callbacks cannot stop the replacement.
    try {
      await previous?.terminate();
    } catch {
      /* Already stopped. Never replay a pending request. */
    } finally {
      this.restarting = false;
    }
    if (this.closed) throw new ProjectError('PROJECT_SERVICE_STOPPED');
    this.stopped = false;
    await this.list(); // Read-only readiness check; no previous write is retried.
  }

  close() {
    this.closed = true;
    this.pending.forEach((t) =>
      t.reject(new ProjectError('PROJECT_SERVICE_STOPPED')),
    );
    this.pending.clear();
    this.worker?.terminate().catch(() => {
      /* Pending calls already failed; never retry writes. */
    });
  }
}
