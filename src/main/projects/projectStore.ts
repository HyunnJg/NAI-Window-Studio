/* eslint import/prefer-default-export: off, no-bitwise: off, no-restricted-syntax: off -- Ordered filesystem operations and POSIX open flags. */
import fs from 'fs';
import sharp from 'sharp';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import {
  REFERENCE_LIMITS,
  referenceSize,
  imageFormat,
  isInpaintPurpose,
  VARIATION_DEFAULTS,
  sceneReferences,
  setSceneReferences,
} from '../../workspaceReference';
import { draftSize } from '../../workspaceCatalog';
import {
  BACKUP_RESOURCE_BYTES,
  validateBackupResources,
} from '../../workspaceBackup';
import type { BackupResources } from '../../workspaceBackup';
import type { ImagePurpose, ReferenceAsset } from '../../workspaceReference';
import {
  PROJECT_FORMAT,
  PROJECT_LIMITS,
  MIN_GENERATION_BYTES,
  ProjectError,
  projectCheck,
  projectId,
  projectHash,
  validateProjectContent,
  validateWorkspaceProject,
  validateImageInput,
  requiredProjectVersion,
  validateReference,
  validateVariation,
  validateReferenceAsset,
  projectReferences,
  draftAssets,
  remainingProjectBytes,
  copyAssetBytes,
} from '../../workspaceProject';
import type {
  BackupProgressListener,
  ProjectContent,
  WorkspaceProject,
  ProjectSnapshot,
  ProjectImageInput,
  EditedCut,
  ProjectListing,
  ResultTrashReport,
} from '../../workspaceProject';
import { IMAGE_RESPONSE_LIMITS, validatePNGBytes } from '../nai/imageResponse';
import { editToolNames, type EditTool } from '../../directorTools';
import { checkAction, checkedThread, conversationBytes } from '../vibeThreadValidation';
import type { VibeThread, ThreadChange } from '../../vibeThread';

const hash = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
function io<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    throw error instanceof ProjectError
      ? error
      : new ProjectError('PROJECT_IO');
  }
}
// Read one bounded regular file through the same fd. Never follow a final symlink/FIFO.
function read(file: string, limit: number, singleLink = false): Uint8Array {
  const before = fs.lstatSync(file);
  projectCheck(before.isFile() && !before.isSymbolicLink(), 'PROJECT_CORRUPT');
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY |
      (fs.constants.O_NOFOLLOW || 0) |
      (fs.constants.O_NONBLOCK || 0),
  );
  try {
    const stat = fs.fstatSync(fd);
    projectCheck(
      stat.isFile() &&
        stat.ino === before.ino &&
        stat.dev === before.dev &&
        (!singleLink || stat.nlink === 1),
      'PROJECT_CORRUPT',
    );
    projectCheck(stat.size > 0, 'PROJECT_CORRUPT');
    projectCheck(stat.size <= limit, 'PROJECT_LIMIT');
    const bytes = new Uint8Array(stat.size);
    let position = 0;
    while (position < bytes.length) {
      const count = fs.readSync(
        fd,
        bytes,
        position,
        bytes.length - position,
        position,
      );
      projectCheck(count > 0, 'PROJECT_CORRUPT');
      position += count;
    }
    projectCheck(
      fs.readSync(fd, new Uint8Array(1), 0, 1, position) === 0,
      'PROJECT_CORRUPT',
    );
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}
// Directory fsync is unavailable through this API on Windows; that platform needs separate validation.
function syncDirectory(directory: string) {
  if (process.platform === 'win32') return;
  const fd = fs.openSync(directory, fs.constants.O_RDONLY);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function writeNew(file: string, bytes: Uint8Array) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new ProjectError('PROJECT_CORRUPT');
  }
}
function decode(bytes: Uint8Array): WorkspaceProject {
  return validateWorkspaceProject(parseJson(bytes));
}
function encode(project: WorkspaceProject, allowCompact = false) {
  const valid = validateWorkspaceProject(project);
  let bytes = Buffer.from(`${JSON.stringify(valid, null, 2)}\n`);
  // Existing compact manifests may fit the read limit only without indentation.
  if (allowCompact && bytes.length > PROJECT_LIMITS.jsonBytes)
    bytes = Buffer.from(JSON.stringify(valid));
  projectCheck(bytes.length <= PROJECT_LIMITS.jsonBytes, 'PROJECT_LIMIT');
  return Uint8Array.from(bytes);
}

function checkedDirectory(folder: string) {
  const stat = fs.lstatSync(folder);
  projectCheck(stat.isDirectory() && !stat.isSymbolicLink(), 'PROJECT_CORRUPT');
  return folder;
}

function checkFreeSpace(target: string, required: number) {
  let space: fs.StatsFs | undefined;
  try {
    space = fs.statfsSync(target);
  } catch {
    // Some mounts cannot report free space. Actual writes still handle ENOSPC.
  }
  if (space && space.bsize > 0 && space.bavail >= 0)
    projectCheck(space.bavail * space.bsize >= required, 'PROJECT_DISK_FULL');
}

// Paths come exclusively from validated project hashes and a closed set of extensions.
// Keep only descriptions in memory, verify and write one image at a time.
function backupAssets(
  project: WorkspaceProject,
  source: string,
  onProgress?: BackupProgressListener,
  target?: string,
  metadataBytes = 0,
) {
  interface Asset {
    sha: string;
    size: number;
    format: 'png' | 'jpeg' | 'webp';
    dimensions?: { width: number; height: number };
  }
  const images = new Map<string, Asset>();
  const refs = new Map<string, Asset>();
  const add = (group: Map<string, Asset>, asset: Asset) => {
    const file = `${asset.sha}.${asset.format}`;
    const previous = group.get(file);
    projectCheck(!previous || previous.size === asset.size, 'PROJECT_CORRUPT');
    if (previous?.dimensions && asset.dimensions)
      projectCheck(
        previous.dimensions.width === asset.dimensions.width &&
          previous.dimensions.height === asset.dimensions.height,
        'PROJECT_CORRUPT',
      );
    if (!previous || asset.dimensions) group.set(file, asset);
  };
  for (const image of project.images)
    add(images, { sha: image.sha256, size: image.pngBytes, format: 'png' });
  for (const ref of projectReferences(project, project.images)) {
    add(refs, {
      sha: ref.sourceHash,
      size: ref.sourceBytes,
      format: ref.sourceFormat ?? 'png',
    });
    add(refs, {
      sha: ref.uploadHash,
      size: ref.uploadBytes,
      format: 'png',
      dimensions: { width: ref.width, height: ref.height },
    });
  }
  const groups = [
    ['images', images],
    ['references', refs],
  ] as const;
  if (target) {
    let required = metadataBytes;
    for (const [, group] of groups)
      for (const asset of group.values()) required += asset.size;
    checkFreeSpace(target, required);
  }
  const total = images.size + refs.size;
  let completed = 0;
  let lastUpdate = 0;
  for (const [name, group] of groups) {
    const to = target && path.join(target, name);
    if (to) fs.mkdirSync(to, { mode: 0o700 });
    for (const [filename, asset] of group) {
      let bytes: Uint8Array;
      try {
        const from = checkedDirectory(path.join(source, name));
        bytes = read(path.join(from, filename), asset.size, true);
        projectCheck(
          bytes.length === asset.size &&
            hash(bytes) === asset.sha &&
            imageFormat(bytes) === asset.format,
          'PROJECT_CORRUPT',
        );
        if (asset.format === 'png') validatePNGBytes(bytes);
        if (asset.dimensions) {
          const header = new DataView(
            bytes.buffer,
            bytes.byteOffset,
            bytes.byteLength,
          );
          projectCheck(
            header.getUint32(16) === asset.dimensions.width &&
              header.getUint32(20) === asset.dimensions.height,
            'PROJECT_CORRUPT',
          );
        }
      } catch {
        throw new ProjectError('PROJECT_CORRUPT');
      }
      if (to) writeNew(path.join(to, filename), bytes);
      completed += 1;
      if (onProgress && (completed === total || Date.now() - lastUpdate >= 250)) {
        onProgress(completed, total);
        lastUpdate = Date.now();
      }
    }
    if (to) syncDirectory(to);
  }
}

function backupMetadata(folder: string) {
  const body = read(path.join(folder, 'backup.json'), 1024, true);
  const parsed = parseJson(body);
  projectCheck(
    parsed && typeof parsed === 'object' && !Array.isArray(parsed),
    'PROJECT_CORRUPT',
  );
  const header = parsed as Record<string, unknown>;
  projectCheck(header.format === 'sdstudio-project-backup', 'PROJECT_CORRUPT');
  projectCheck(header.version === 1, 'PROJECT_VERSION');
  const {
    backupId,
    projectHash: manifestSHA,
    picksHash,
    resourcesHash,
  } = header;
  projectCheck(Object.keys(header).length === 6, 'PROJECT_CORRUPT');
  projectId(backupId);
  projectHash(manifestSHA);
  projectHash(picksHash);
  projectHash(resourcesHash);
  const checked = (filename: string, limit: number, sha: string) => {
    const bytes = read(path.join(folder, filename), limit, true);
    projectCheck(hash(bytes) === sha, 'PROJECT_CORRUPT');
    return bytes;
  };
  const project = decode(
    checked('project.json', PROJECT_LIMITS.jsonBytes, manifestSHA),
  );
  projectCheck(project.id !== backupId, 'PROJECT_CORRUPT');
  const selected = parseJson(
    checked('result-picks.v1.json', 1 + 39 * PROJECT_LIMITS.results, picksHash),
  );
  projectCheck(
    Array.isArray(selected) && selected.length <= project.images.length,
    'PROJECT_CORRUPT',
  );
  const keys = new Set<unknown>(selected);
  const picks = project.images
    .map((image) => image.id)
    .filter((id) => keys.has(id));
  projectCheck(picks.length === selected.length, 'PROJECT_CORRUPT');
  const resources = validateBackupResources(
    parseJson(checked('resources.json', BACKUP_RESOURCE_BYTES, resourcesHash)),
    project,
  );
  return { backupId, project, picks, resources, revision: hash(body) };
}

export class ProjectStore {
  constructor(
    private readonly profile: string,
    private readonly backupProgress?: BackupProgressListener,
  ) {
    projectCheck(path.isAbsolute(profile));
  }

  private directory(parts: string[], create = false): string {
    let current = this.profile;
    for (const part of ['', 'projects-v1', ...parts]) {
      if (part) current = path.join(current, part);
      try {
        const stat = fs.lstatSync(current);
        projectCheck(
          stat.isDirectory() && !stat.isSymbolicLink(),
          'PROJECT_CORRUPT',
        );
      } catch (error) {
        if ((error as { code?: string }).code !== 'ENOENT') throw error;
        if (!create) throw new ProjectError('PROJECT_NOT_FOUND');
        // Non-recursive mkdir: validate each component instead of following an existing link.
        fs.mkdirSync(current, { mode: 0o700 });
        syncDirectory(path.dirname(current));
      }
    }
    return current;
  }

  private folder(id: string, create = false) {
    projectId(id);
    return this.directory([id], create);
  }

  private static immutable(file: string, bytes: Uint8Array) {
    try {
      writeNew(file, bytes);
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error;
      projectCheck(
        Buffer.from(
          read(file, Math.max(PROJECT_LIMITS.jsonBytes, bytes.length)),
        ).equals(Uint8Array.from(bytes)),
        'PROJECT_CORRUPT',
      );
    }
  }

  private images(project: WorkspaceProject) {
    for (const image of project.images) {
      let bytes: Uint8Array;
      try {
        bytes = read(
          path.join(
            this.directory([project.id, 'images']),
            `${image.sha256}.png`,
          ),
          32 * 1024 * 1024,
        );
      } catch {
        throw new ProjectError('PROJECT_CORRUPT');
      }
      projectCheck(
        bytes.length === image.pngBytes && hash(bytes) === image.sha256,
        'PROJECT_CORRUPT',
      );
    }
  }

  private readSnapshot(
    id: string,
    file: string,
    verifyImages = true,
  ): ProjectSnapshot {
    const bytes = read(file, PROJECT_LIMITS.jsonBytes);
    const project = decode(bytes);
    projectCheck(project.id === id, 'PROJECT_CORRUPT');
    if (verifyImages) {
      this.images(project);
      this.verifyReferences(project);
    }
    return { project, revision: hash(bytes) };
  }

  private listing(id: string, folder: string): ProjectListing {
    const file = path.join(folder, 'project.json');
    const { project, revision } = this.readSnapshot(id, file, false);
    const picks = fs.lstatSync(path.join(folder, 'result-picks.v1.json'), { throwIfNoEntry: false });
    return {
      id, name: project.name, revision,
      modifiedAt: Math.max(fs.lstatSync(file).mtimeMs, picks?.isFile() ? picks.mtimeMs : 0),
      resultCount: project.images.length,
    };
  }

  list(): ProjectListing[] {
    return io(() => {
      let root: string;
      try {
        root = this.directory([]);
      } catch (error) {
        if (error instanceof ProjectError && error.code === 'PROJECT_NOT_FOUND')
          return [];
        throw error;
      }
      const names = fs
        .readdirSync(root)
        .filter((name) => /^[a-f0-9-]{36}$/.test(name))
        .sort();
      projectCheck(names.length <= 1000, 'PROJECT_LIMIT');
      return names.map((id) => {
        try {
          return this.listing(id, this.folder(id));
        } catch (error) {
          return {
            id,
            error: error instanceof ProjectError ? error.code : 'PROJECT_IO',
          } as ProjectListing;
        }
      });
    });
  }

  listTrash(): ProjectListing[] {
    return io(() => {
      let root: string;
      try {
        root = this.directory(['.trash']);
      } catch (error) {
        if (error instanceof ProjectError && error.code === 'PROJECT_NOT_FOUND')
          return [];
        throw error;
      }
      const ids = fs
        .readdirSync(root)
        .filter((name) => /^(?:deleting-)?[a-f0-9-]{36}$/.test(name))
        .sort();
      projectCheck(ids.length <= 1000, 'PROJECT_LIMIT');
      return ids.map((entry) => {
        const id = entry.replace(/^deleting-/, '');
        try {
          projectId(id);
          if (entry !== id) return { id, deleting: true as const };
          return this.listing(id, this.directory(['.trash', id]));
        } catch (error) {
          return {
            id,
            error: error instanceof ProjectError ? error.code : 'PROJECT_IO',
          } as ProjectListing;
        }
      });
    });
  }

  private static exists(file: string): boolean {
    try {
      fs.lstatSync(file);
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return false;
      throw error;
    }
  }

  private static publishDirectory(
    parent: string,
    name: string,
    build: (stage: string) => void,
  ) {
    const destination = path.join(parent, name);
    let stage: string | undefined;
    try {
      stage = fs.mkdtempSync(path.join(parent, '.sdstudio-backup-'));
      build(stage);
      syncDirectory(stage);
      projectCheck(!ProjectStore.exists(destination), 'PROJECT_CONFLICT');
      fs.renameSync(stage, destination);
      stage = undefined;
      syncDirectory(parent);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC')
        throw new ProjectError('PROJECT_DISK_FULL');
      throw error;
    } finally {
      if (stage) fs.rmSync(stage, { recursive: true, force: true });
    }
  }

  private externalFolder(folder: string) {
    projectCheck(typeof folder === 'string' && path.isAbsolute(folder));
    const directory = fs.realpathSync(checkedDirectory(folder));
    const profile = ProjectStore.exists(this.profile)
      ? fs.realpathSync(this.profile)
      : path.resolve(this.profile);
    const relative = path.relative(profile, directory);
    projectCheck(
      relative === '..' ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative),
      'PROJECT_INPUT',
    );
    return directory;
  }

  writeBackup(
    parent: string,
    id: string,
    revision: string,
    resources: BackupResources,
  ): string {
    return this.withRevision(id, revision, ({ project }, source) => {
      const directory = this.externalFolder(parent);
      const manifest = encode(project, true);
      const resourcesBytes = Buffer.from(
        JSON.stringify(validateBackupResources(resources, project)),
      );
      projectCheck(
        resourcesBytes.length <= BACKUP_RESOURCE_BYTES,
        'PROJECT_LIMIT',
      );
      const selected = this.readPickFile(id);
      const picks = Buffer.from(
        JSON.stringify(
          project.images.map((i) => i.id).filter((key) => selected.has(key)),
        ),
      );
      const backupId = randomUUID();
      const name = `sdstudio-backup-${backupId}`;
      const header = Buffer.from(JSON.stringify({
        format: 'sdstudio-project-backup',
        version: 1,
        backupId,
        projectHash: hash(manifest),
        picksHash: hash(picks),
        resourcesHash: hash(resourcesBytes),
      }));
      ProjectStore.publishDirectory(directory, name, (stage) => {
        const metadataBytes = manifest.length + picks.length + resourcesBytes.length + header.length;
        backupAssets(project, source, this.backupProgress, stage, metadataBytes);
        writeNew(path.join(stage, 'project.json'), manifest);
        writeNew(path.join(stage, 'result-picks.v1.json'), picks);
        writeNew(path.join(stage, 'resources.json'), resourcesBytes);
        writeNew(path.join(stage, 'backup.json'), header);
      });
      return name;
    });
  }

  readBackup(folder: string): {
    project: WorkspaceProject;
    resources: BackupResources;
    revision: string;
  } {
    return io(() => {
      const source = this.externalFolder(folder);
      const { project, resources, revision } = backupMetadata(source);
      backupAssets(project, source, this.backupProgress);
      return { project, resources, revision };
    });
  }

  restoreBackup(folder: string, expectedRevision: string): ProjectSnapshot {
    return io(() => {
      projectHash(expectedRevision);
      const source = this.externalFolder(folder);
      const backup = backupMetadata(source);
      projectCheck(backup.revision === expectedRevision, 'PROJECT_CONFLICT');
      const { backupId: id, picks } = backup;
      const project = { ...backup.project, id };
      const manifest = encode(project, true);
      const snapshot = { project, revision: hash(manifest) };
      const root = this.directory([], true);
      const trash = path.join(root, '.trash');
      if (ProjectStore.exists(trash)) {
        checkedDirectory(trash);
        projectCheck(
          !ProjectStore.exists(path.join(trash, id)) &&
            !ProjectStore.exists(path.join(trash, `deleting-${id}`)),
          'PROJECT_BACKUP_TRASH_CONFLICT',
        );
      }
      if (ProjectStore.exists(path.join(root, id))) {
        // Only our own intact, unchanged restore can be resumed after a partial resource import.
        return this.withRevision(id, snapshot.revision, (current, existing) => {
          const receipt = path.join(existing, 'backup-origin.v1');
          projectCheck(
            ProjectStore.exists(receipt) &&
              Buffer.from(read(receipt, 64, true)).toString() ===
                expectedRevision &&
              JSON.stringify(this.resultPicks(id)) === JSON.stringify(picks),
            'PROJECT_CONFLICT',
          );
          backupAssets(project, source, (done, total) => this.backupProgress?.(done, total * 2));
          backupAssets(project, existing, (done, total) => this.backupProgress?.(total + done, total * 2));
          return current;
        });
      }
      projectCheck(
        fs.readdirSync(root).filter((name) => /^[a-f0-9-]{36}$/.test(name))
          .length < 1000,
        'PROJECT_LIMIT',
      );
      const pickBytes = Buffer.from(JSON.stringify(picks));
      ProjectStore.publishDirectory(root, id, (stage) => {
        const metadataBytes = manifest.length + pickBytes.length + expectedRevision.length;
        backupAssets(project, source, this.backupProgress, stage, metadataBytes);
        fs.mkdirSync(path.join(stage, 'history'), { mode: 0o700 });
        writeNew(path.join(stage, 'project.json'), manifest);
        writeNew(
          path.join(stage, 'result-picks.v1.json'),
          pickBytes,
        );
        writeNew(
          path.join(stage, 'backup-origin.v1'),
          Buffer.from(expectedRevision),
        );
      });
      return snapshot;
    });
  }

  trashProject(id: string): void {
    io(() => {
      const folder = this.folder(id);
      const trash = this.directory(['.trash'], true);
      projectCheck(
        fs
          .readdirSync(trash)
          .filter((name) => /^(?:deleting-)?[a-f0-9-]{36}$/.test(name)).length <
          1000,
        'PROJECT_LIMIT',
      );
      projectCheck(
        !ProjectStore.exists(path.join(trash, `deleting-${id}`)),
        'PROJECT_CONFLICT',
      );
      const destination = path.join(trash, id);
      projectCheck(!ProjectStore.exists(destination), 'PROJECT_CONFLICT');
      const lock = path.join(folder, 'write.lock');
      // Close the handle before moving the directory (Windows); the exclusive file still gates writers.
      try {
        writeNew(lock, Buffer.from('project-trash-v1\n'));
      } catch (error) {
        if ((error as { code?: string }).code === 'EEXIST')
          throw new ProjectError('PROJECT_BUSY');
        throw error;
      }
      let moved = false;
      try {
        fs.renameSync(folder, destination);
        moved = true;
        syncDirectory(this.directory([]));
        syncDirectory(trash);
      } finally {
        fs.unlinkSync(path.join(moved ? destination : folder, 'write.lock'));
        syncDirectory(moved ? destination : folder);
      }
    });
  }

  purgeProject(id: string, confirmed: boolean): void {
    projectId(id);
    projectCheck(confirmed === true);
    io(() => {
      const trash = this.directory(['.trash']);
      const stagedName = `deleting-${id}`;
      const staged = path.join(trash, stagedName);
      if (!ProjectStore.exists(staged)) {
        const source = this.directory(['.trash', id]);
        fs.renameSync(source, staged);
        syncDirectory(trash);
      } else {
        projectCheck(
          !ProjectStore.exists(path.join(trash, id)),
          'PROJECT_CONFLICT',
        );
      }
      // After a crash or partial removal the row can finish deletion, never restore a partial project.
      fs.rmSync(this.directory(['.trash', stagedName]), { recursive: true });
      syncDirectory(trash);
    });
  }

  restoreProject(id: string): void {
    io(() => {
      projectId(id);
      const source = this.directory(['.trash', id]);
      const root = this.directory([]);
      projectCheck(
        fs.readdirSync(root).filter((name) => /^[a-f0-9-]{36}$/.test(name))
          .length < 1000,
        'PROJECT_LIMIT',
      );
      const destination = path.join(root, id);
      projectCheck(!ProjectStore.exists(destination), 'PROJECT_CONFLICT');
      // Preserve any crash-left lock and every original byte. Opening will verify the data separately.
      fs.renameSync(source, destination);
      syncDirectory(root);
      syncDirectory(this.directory(['.trash']));
    });
  }

  private readThreads(id: string): VibeThread[] {
    const file = path.join(this.folder(id), 'vibe-threads.v1.json');
    if (!ProjectStore.exists(file)) return [];
    try {
      const data = parseJson(read(file, conversationBytes, true)) as { projectId:string; threads:VibeThread[] };
      projectCheck(data.projectId === id && Array.isArray(data.threads) && data.threads.length <= 100);
      const items = data.threads.map(checkedThread);
      projectCheck(new Set(items.map(t => t.id)).size === items.length);
      return items;
    } catch { throw new ProjectError('PROJECT_CORRUPT'); }
  }

  vibeThreads(id: string) {
    return io(() => {
      this.readManifest(id);
      return this.readThreads(id);
    });
  }

  changeVibeThreads(id: string, revision: string, change: ThreadChange) {
    return this.withRevision(id, revision, (_snapshot, folder) => {
      const threads = this.readThreads(id);
      if (change.op === 'save') {
        projectCheck(threads.length < 100, 'PROJECT_LIMIT');
        const thread = checkedThread({ id:randomUUID(), title:change.title, turns:change.turns });
        projectCheck(!threads.some(t => t.title === thread.title), 'PROJECT_CONFLICT');
        threads.unshift(thread);
      } else {
        projectId(change.id);
        const index = threads.findIndex(t => t.id === change.id);
        projectCheck(index >= 0, 'PROJECT_NOT_FOUND');
        if (change.op === 'delete') threads.splice(index, 1);
        else {
          projectCheck(change.op === 'mark');
          const item = threads[index].turns.find(t => t.id === change.turnId);
          projectCheck(item && item.outcome === 'suggested' && !!item.review === (change.action === 'picked'));
          item.action = checkAction(change.action);
        }
      }
      const bytes = Buffer.from(JSON.stringify({ projectId:id, threads }));
      projectCheck(bytes.length <= conversationBytes, 'PROJECT_LIMIT');
      const temporary = path.join(folder, `.vibe-${randomUUID()}.tmp`);
      try {
        writeNew(temporary, bytes);
        fs.renameSync(temporary, path.join(folder, 'vibe-threads.v1.json'));
        syncDirectory(folder);
      } finally {
        if (ProjectStore.exists(temporary)) fs.unlinkSync(temporary);
      }
      return threads;
    });
  }

  private readPickFile(id: string): Set<string> {
    const file = path.join(this.folder(id), 'result-picks.v1.json');
    if (!ProjectStore.exists(file)) return new Set();
    // A compact JSON array uses 39 bytes per quoted UUID with its separator.
    const bytes = read(file, 1 + 39 * PROJECT_LIMITS.results);
    try {
      const ids: unknown = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      );
      projectCheck(Array.isArray(ids) && ids.length <= PROJECT_LIMITS.results);
      ids.forEach(projectId);
      projectCheck(new Set(ids).size === ids.length);
      return new Set(ids);
    } catch {
      throw new ProjectError('PROJECT_CORRUPT');
    }
  }

  resultPicks(id: string): string[] {
    return io(() => {
      const { project } = this.readManifest(id);
      const picks = this.readPickFile(id);
      return project.images
        .map((image) => image.id)
        .filter((key) => picks.has(key));
    });
  }

  setResultPicks(
    id: string,
    revision: string,
    ids: string[],
    picked: boolean,
  ): string[] {
    projectCheck(
      Array.isArray(ids) &&
        ids.length > 0 &&
        ids.length <= PROJECT_LIMITS.results,
    );
    ids.forEach(projectId);
    projectCheck(
      new Set(ids).size === ids.length && typeof picked === 'boolean',
    );
    return this.withRevision(id, revision, ({ project }, folder) => {
      const visible = new Set(project.images.map((image) => image.id));
      project.trashedImageIds?.forEach((key) => visible.delete(key));
      projectCheck(
        ids.every((key) => visible.has(key)),
        'PROJECT_NOT_FOUND',
      );
      const picks = this.readPickFile(id);
      ids.forEach((key) => {
        if (picked) picks.add(key);
        else picks.delete(key);
      });
      const next = project.images
        .map((image) => image.id)
        .filter((key) => picks.has(key));
      const temporary = path.join(folder, `.picks-${randomUUID()}.tmp`);
      try {
        writeNew(temporary, Buffer.from(JSON.stringify(next)));
        fs.renameSync(temporary, path.join(folder, 'result-picks.v1.json'));
        syncDirectory(folder);
      } finally {
        if (ProjectStore.exists(temporary)) fs.unlinkSync(temporary);
      }
      return next;
    });
  }

  setImageDeleted(
    id: string,
    revision: string,
    imageIds: string | string[],
    deleted: boolean | 'remove',
  ): ProjectSnapshot {
    const requested = Array.isArray(imageIds) ? imageIds : [imageIds];
    projectCheck((typeof deleted === 'boolean' || deleted === 'remove') && requested.length > 0 &&
      requested.length <= PROJECT_LIMITS.results && new Set(requested).size === requested.length);
    requested.forEach(projectId);
    return this.update(id, revision, (current) => {
      const images = new Map(current.images.map((image) => [image.id, image]));
      const ids = new Set(current.trashedImageIds);
      if (deleted === 'remove') {
        const removing = new Set(requested);
        for (const key of removing)
          projectCheck(images.has(key) && !ids.has(key), 'PROJECT_NOT_FOUND');
        return { ...current, images: current.images.filter(image => !removing.has(image.id)) };
      }
      const verifiedSizes = new Map<string, number>();
      let changed = false;
      for (const key of requested) {
        const image = images.get(key);
        projectCheck(image, 'PROJECT_NOT_FOUND');
        if (ids.has(key) === deleted) continue;
        changed = true;
        if (deleted) ids.add(key);
        else {
          const size = verifiedSizes.get(image.sha256) ?? this.readPNG(id, image.sha256).length;
          projectCheck(size === image.pngBytes, 'PROJECT_CORRUPT');
          verifiedSizes.set(image.sha256, size);
          ids.delete(key);
        }
      }
      if (!changed) return current;
      return {
        ...current,
        version: Math.max(current.version, 6) as WorkspaceProject['version'],
        trashedImageIds: [...ids],
      };
    });
  }

  open(id: string): ProjectSnapshot {
    return io(() =>
      this.readSnapshot(id, path.join(this.folder(id), 'project.json')),
    );
  }

  // Internal metadata read: validate the manifest, but leave PNG verification to the requested operation.
  readManifest(id: string): ProjectSnapshot {
    return io(() =>
      this.readSnapshot(id, path.join(this.folder(id), 'project.json'), false),
    );
  }

  image(id: string, imageId: string, revision?: string): Uint8Array {
    return io(() => {
      projectId(imageId);
      const snapshot = this.readManifest(id);
      if (revision !== undefined)
        projectCheck(snapshot.revision === revision && !snapshot.project.trashedImageIds?.includes(imageId), 'PROJECT_CONFLICT');
      const image = snapshot.project.images.find((item) => item.id === imageId);
      projectCheck(image, 'PROJECT_NOT_FOUND');
      const bytes = this.readPNG(id, image.sha256);
      projectCheck(bytes.length === image.pngBytes, 'PROJECT_CORRUPT');
      return bytes;
    });
  }

  private createSnapshot(
    content: ProjectContent,
    images: WorkspaceProject['images'],
    sourceId?: string,
    trashedImageIds?: string[],
    copiedPicks: string[] = [],
  ): ProjectSnapshot {
    const root = this.directory([], true);
    projectCheck(
      fs.readdirSync(root).filter((name) => /^[a-f0-9-]{36}$/.test(name))
        .length < 1000,
      'PROJECT_LIMIT',
    );
    const id = randomUUID();
    const project: WorkspaceProject = {
      format: PROJECT_FORMAT,
      version: Math.max(
        trashedImageIds !== undefined ? 6 : 1,
        requiredProjectVersion(content, images),
      ) as WorkspaceProject['version'],
      id,
      ...content,
      images,
      ...(trashedImageIds !== undefined
        ? { trashedImageIds: [...trashedImageIds] }
        : {}),
    };
    const bytes = encode(project);
    projectCheck(sourceId || projectReferences(project, images).length === 0);
    const picks = Buffer.from(JSON.stringify(copiedPicks));
    ProjectStore.publishDirectory(root, id, stage => {
      fs.mkdirSync(path.join(stage, 'images'), { mode: 0o700 });
      if (sourceId) {
        checkFreeSpace(stage, copyAssetBytes(content, images) + bytes.length + (copiedPicks.length ? picks.length : 0));
        this.copyReferences(sourceId, project, stage);
        for (const image of images) {
          const original = this.readPNG(sourceId, image.sha256);
          projectCheck(original.length === image.pngBytes, 'PROJECT_CORRUPT');
          ProjectStore.immutable(path.join(stage, 'images', image.sha256 + '.png'), original);
        }
        syncDirectory(path.join(stage, 'images'));
      }
      fs.mkdirSync(path.join(stage, 'history'), { mode: 0o700 });
      if (copiedPicks.length) writeNew(path.join(stage, 'result-picks.v1.json'), picks);
      writeNew(path.join(stage, 'project.json'), bytes);
    });
    return { project: structuredClone(project), revision: hash(bytes) };
  }

  create(content: unknown, referenceSourceId?: string): ProjectSnapshot {
    if (referenceSourceId !== undefined) projectId(referenceSourceId);
    return io(() =>
      this.createSnapshot(
        validateProjectContent(content),
        [],
        referenceSourceId,
      ),
    );
  }

  // The same project lock covers the revision check, atomic replacement and any asset sweep.
  private withRevision<T>(
    id: string,
    revision: string,
    action: (
      current: ProjectSnapshot,
      folder: string,
      previous: Uint8Array,
    ) => T,
  ): T {
    return io(() => {
      projectHash(revision);
      const folder = this.folder(id);
      const lock = path.join(folder, 'write.lock');
      let fd: number;
      try {
        fd = fs.openSync(lock, 'wx', 0o600);
      } catch (error) {
        if ((error as { code?: string }).code === 'EEXIST')
          throw new ProjectError('PROJECT_BUSY');
        throw error;
      }
      try {
        const current = this.readSnapshot(
          id,
          path.join(folder, 'project.json'),
          false,
        );
        projectCheck(current.revision === revision, 'PROJECT_CONFLICT');
        const previous = read(
          path.join(folder, 'project.json'),
          PROJECT_LIMITS.jsonBytes,
        );
        projectCheck(hash(previous) === revision, 'PROJECT_CONFLICT');
        return action(current, folder, previous);
      } finally {
        fs.closeSync(fd);
        fs.unlinkSync(lock);
      }
    });
  }

  private commit(
    current: ProjectSnapshot,
    folder: string,
    previous: Uint8Array,
    next: WorkspaceProject,
  ): ProjectSnapshot {
    const {
      revision,
      project: { id },
    } = current;

    const bytes = encode(next);
    if (hash(bytes) === revision) return current; // Unchanged explicit save adds no history.
    const revisions = this.history(id);
    projectCheck(
      revisions.includes(revision) || revisions.length < 1000,
      'PROJECT_HISTORY_LIMIT',
    );
    const history = this.directory([id, 'history'], true);
    ProjectStore.immutable(path.join(history, `${revision}.json`), previous);
    syncDirectory(history);
    const temporary = path.join(folder, `.next-${randomUUID()}.json`);
    try {
      writeNew(temporary, bytes);
      fs.renameSync(temporary, path.join(folder, 'project.json'));
      syncDirectory(folder);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    return { project: next, revision: hash(bytes) };
  }

  private update(
    id: string,
    revision: string,
    action: (project: WorkspaceProject, folder: string) => WorkspaceProject,
  ): ProjectSnapshot {
    return this.withRevision(id, revision, (current, folder, previous) =>
      this.commit(
        current,
        folder,
        previous,
        action(structuredClone(current.project), folder),
      ),
    );
  }

  emptyResultTrash(id: string, revision: string, confirmed: boolean) {
    projectCheck(confirmed === true);
    return this.withRevision(id, revision, (current, folder, previous) => {
      const hidden = new Set(current.project.trashedImageIds);
      const snapshot = hidden.size
        ? this.commit(current, folder, previous, {
            ...current.project,
            images: current.project.images.filter(
              (image) => !hidden.has(image.id),
            ),
            trashedImageIds: [],
          })
        : current;
      const report: ResultTrashReport = {
        removedResults: hidden.size,
        deletedFiles: 0,
        deletedBytes: 0,
        cleanupIncomplete: false,
      };
      // The list is already durable. A cleanup failure must not report a failed manifest write.
      try {
        // The pre-empty manifest is now an immutable history entry and includes all surviving records.
        this.cleanResultFiles(current.project, report);
      } catch {
        report.cleanupIncomplete = true;
      }
      return { snapshot, report };
    });
  }

  private cleanResultFiles(
    project: WorkspaceProject,
    report: ResultTrashReport,
  ) {
    const { id } = project;
    const directory = this.directory([id, 'images']);
    const candidates = new Set(
      fs
        .readdirSync(directory, { withFileTypes: true })
        .filter(
          (entry) => entry.isFile() && /^[0-9a-f]{64}\.png$/.test(entry.name),
        )
        .map((entry) => entry.name.slice(0, -4)),
    );
    const retain = (manifest: WorkspaceProject) => {
      manifest.images.forEach((image) => candidates.delete(image.sha256));
      for (const asset of projectReferences(manifest, manifest.images)) {
        candidates.delete(asset.sourceHash);
        candidates.delete(asset.uploadHash);
      }
    };
    retain(project);
    if (!candidates.size) return;
    const history = this.directory([id, 'history']);
    const entries = fs.readdirSync(history, { withFileTypes: true });
    projectCheck(entries.length <= 1000, 'PROJECT_HISTORY_LIMIT');
    for (const entry of entries) {
      projectCheck(
        entry.isFile() && /^[0-9a-f]{64}\.json$/.test(entry.name),
        'PROJECT_CORRUPT',
      );
      const snapshot = this.readSnapshot(
        id,
        path.join(history, entry.name),
        false,
      );
      projectCheck(
        snapshot.revision === entry.name.slice(0, -5),
        'PROJECT_CORRUPT',
      );
      retain(snapshot.project);
      if (!candidates.size) return;
    }
    for (const digest of candidates) {
      try {
        const size = ProjectStore.unlinkOrphanResult(
          path.join(directory, `${digest}.png`),
          digest,
        );
        if (size) {
          report.deletedFiles += 1;
          report.deletedBytes += size;
        }
      } catch {
        report.cleanupIncomplete = true;
      }
    }
    if (report.deletedFiles) syncDirectory(directory);
  }

  private static unlinkOrphanResult(file: string, digest: string): number {
    const before = fs.lstatSync(file);
    if (!before.isFile() || before.nlink !== 1) return 0;
    const bytes = read(file, 32 * 1024 * 1024);
    projectCheck(hash(bytes) === digest, 'PROJECT_CORRUPT');
    validatePNGBytes(bytes);
    const after = fs.lstatSync(file);
    projectCheck(
      after.isFile() &&
        after.nlink === 1 &&
        after.ino === before.ino &&
        after.dev === before.dev &&
        after.size === bytes.length &&
        after.ctimeMs === before.ctimeMs,
      'PROJECT_CORRUPT',
    );
    fs.unlinkSync(file);
    return bytes.length;
  }

  save(id: string, revision: string, content: unknown): ProjectSnapshot {
    const validated = validateProjectContent(content);
    return this.update(id, revision, (current) => {
      const known = new Set(
        projectReferences(current, current.images).map((r) =>
          JSON.stringify(r),
        ),
      );
      for (const r of projectReferences(validated)) {
        if (!known.has(JSON.stringify(r))) this.referenceBytes(id, r);
      }
      return {
        ...current,
        ...validated,
        version: Math.max(
          current.version,
          requiredProjectVersion(validated, current.images),
        ) as WorkspaceProject['version'],
      };
    });
  }

  generationSnapshot(
    id: string,
    revision: string,
    value?: unknown,
  ): ProjectSnapshot {
    const snapshot = this.readManifest(id);
    projectCheck(snapshot.revision === revision, 'PROJECT_CONFLICT');
    projectCheck(
      !fs.existsSync(path.join(this.folder(id), 'write.lock')),
      'PROJECT_BUSY',
    );
    projectCheck(
      snapshot.project.images.length < PROJECT_LIMITS.results,
      'PROJECT_RESULT_LIMIT',
    );
    projectCheck(
      remainingProjectBytes(snapshot.project) >= MIN_GENERATION_BYTES,
      'PROJECT_GENERATION_SPACE',
    );
    projectCheck(this.history(id).length < 1000, 'PROJECT_HISTORY_LIMIT');
    if (value !== undefined) {
      const input = validateImageInput(value);
      for (const asset of draftAssets(input.draft))
        this.referenceBytes(id, asset);
      encode({
        ...snapshot.project,
        version: Math.max(
          snapshot.project.version,
          requiredProjectVersion(snapshot.project, [
            ...snapshot.project.images,
            input,
          ]),
        ) as WorkspaceProject['version'],
        images: [
          ...snapshot.project.images,
          {
            ...input,
            id: randomUUID(),
            sha256: '0'.repeat(64),
            pngBytes: 32 * 1024 * 1024,
          },
        ],
      });
    }
    return snapshot;
  }

  // Main-only: future generation code supplies verified PNG bytes and an explicit request snapshot.
  // No renderer PNG/path import IPC is exposed in this step.
  addPNG(
    id: string,
    revision: string,
    input: unknown,
    value: Uint8Array,
    imageId: string = randomUUID(),
  ): ProjectSnapshot {
    projectId(imageId);
    const info: ProjectImageInput = validateImageInput(input);
    let png: Uint8Array;
    try {
      png = validatePNGBytes(value);
    } catch {
      throw new ProjectError('PROJECT_CORRUPT');
    }
    return this.update(id, revision, (current, folder) => {
      projectCheck(current.scenes.some((s) => s.id === info.sceneId));
      for (const asset of draftAssets(info.draft))
        this.referenceBytes(id, asset);
      const sha256 = hash(png);
      const context = current.scenes.find(s => s.id === info.sceneId)?.naming;
      const prior = current.images.filter(i => !i.origin && i.sceneId === info.sceneId);
      const shot = 1 + Math.max(prior.length, ...prior.map(i => !i.origin ? i.naming?.shot ?? 0 : 0));
      const image = { ...info, id: imageId, sha256, pngBytes: png.length, ...(context && { naming: { ...context, shot } }) };
      const next = {
        ...current,
        version: Math.max(
          current.version,
          requiredProjectVersion(current, [...current.images, image]),
        ) as WorkspaceProject['version'],
        images: [...current.images, image],
      };
      encode(next); // Validate count/total/JSON bounds before any image write.
      this.directory([id, 'images'], true);
      ProjectStore.immutable(path.join(folder, 'images', `${sha256}.png`), png);
      syncDirectory(path.join(folder, 'images'));
      return next;
    });
  }

  addEditedCuts(
    id: string,
    revision: string,
    sceneId: string,
    sourceId: string | undefined,
    tool: EditTool,
    cuts: EditedCut[],
  ): ProjectSnapshot {
    projectCheck(
      typeof tool === 'string' && Object.hasOwn(editToolNames, tool),
    );
    projectCheck(Array.isArray(cuts) && cuts.length > 0 && cuts.length <= 16);
    projectCheck(cuts.every((cut) => cut?.bytes instanceof Uint8Array));
    projectCheck(
      cuts.reduce((total, cut) => total + cut.bytes.byteLength, 0) <=
        IMAGE_RESPONSE_LIMITS.zipBytes,
      'PROJECT_LIMIT',
    );
    if (sourceId !== undefined) projectId(sourceId);
    const records = cuts.map((cut) => {
      projectId(cut?.id);
      const png = validatePNGBytes(cut.bytes);
      return {
        origin: 'edited' as const,
        id: cut.id,
        sceneId,
        tool,
        ...(sourceId && { sourceId }),
        sha256: hash(png),
        pngBytes: png.byteLength,
      };
    });
    projectCheck(
      new Set(records.map((record) => record.id)).size === records.length,
    );
    try {
      return this.update(id, revision, (current, folder) => {
        // A retry can arrive with the latest revision after another save refreshed the UI.
        const existingIds = new Set(current.images.map(image => image.id));
        projectCheck(records.every(record => !existingIds.has(record.id)), 'PROJECT_CONFLICT');
        const source = current.images.find((image) => image.id === sourceId);
        projectCheck(
          sourceId
            ? source?.sceneId === sceneId
            : current.scenes.some((scene) => scene.id === sceneId),
        );
        const images = [...current.images];
        let at = source ? images.indexOf(source) + 1 : images.length;
        while (source && at < images.length) {
          const sibling = images[at];
          if (sibling.origin !== 'edited' || sibling.sourceId !== sourceId)
            break;
          at++;
        }
        const editNumbers = images.flatMap(image =>
          image.origin === 'edited' && image.sceneId === sceneId ? [image.editNumber ?? 0] : [],
        );
        const previousNumber = Math.max(editNumbers.length, ...editNumbers);
        images.splice(at, 0, ...records.map((record, index) => ({ ...record, editNumber: previousNumber + index + 1 })));
        const next = { ...current, images, version: Math.max(current.version, 15) as WorkspaceProject['version'] };
        encode(next);
        this.directory([id, 'images'], true);
        for (const [index, image] of records.entries())
          ProjectStore.immutable(
            path.join(folder, 'images', image.sha256 + '.png'),
            cuts[index].bytes,
          );
        syncDirectory(path.join(folder, 'images'));
        return next;
      });
    } catch (error) {
      // The worker may have committed successfully before the reply was lost.
      if (!(error instanceof ProjectError) || error.code !== 'PROJECT_CONFLICT')
        throw error;
      const snapshot = this.readManifest(id);
      const hidden = new Set(snapshot.project.trashedImageIds);
      const complete = records.every((record) => {
        const existing = snapshot.project.images.find(
          (image) => image.id === record.id,
        );
        return (
          existing?.origin === 'edited' &&
          !hidden.has(record.id) &&
          existing.sourceId === sourceId &&
          existing.sceneId === sceneId &&
          existing.tool === tool &&
          existing.sha256 === record.sha256 &&
          existing.pngBytes === record.pngBytes
        );
      });
      if (!complete) throw error;
      return snapshot;
    }
  }

  readPNG(id: string, sha256: string): Uint8Array {
    return io(() => {
      projectHash(sha256);
      this.folder(id);
      const bytes = read(
        path.join(this.directory([id, 'images']), `${sha256}.png`),
        32 * 1024 * 1024,
      );
      projectCheck(hash(bytes) === sha256, 'PROJECT_CORRUPT');
      return Uint8Array.from(bytes);
    });
  }

  private referenceFile(
    id: string,
    sha256: string,
    expectedBytes: number,
    extension = 'png',
  ): Uint8Array {
    projectHash(sha256);
    let bytes: Uint8Array;
    try {
      bytes = read(
        path.join(this.directory([id, 'references']), `${sha256}.${extension}`),
        REFERENCE_LIMITS.sourceBytes,
      );
    } catch {
      throw new ProjectError('PROJECT_CORRUPT');
    }
    projectCheck(
      hash(bytes) === sha256 && bytes.length === expectedBytes,
      'PROJECT_CORRUPT',
    );
    return bytes;
  }

  referenceBytes(id: string, value: unknown): Uint8Array {
    return io(() => {
      let r: ReferenceAsset;
      if (value && typeof value === 'object' && 'role' in value)
        r = validateReference(value);
      else if (value && typeof value === 'object' && 'noise' in value)
        r = validateVariation(value);
      else r = validateReferenceAsset(value);
      this.referenceFile(id, r.sourceHash, r.sourceBytes, r.sourceFormat);
      const bytes = this.referenceFile(id, r.uploadHash, r.uploadBytes);
      const b = Buffer.from(bytes);
      projectCheck(
        b.readUInt32BE(16) === r.width && b.readUInt32BE(20) === r.height,
        'PROJECT_CORRUPT',
      );
      return Uint8Array.from(bytes);
    });
  }

  private verifyReferences(project: WorkspaceProject) {
    const seen = new Set<string>();
    for (const r of projectReferences(project, project.images)) {
      const key = JSON.stringify(r);
      if (!seen.has(key)) {
        this.referenceBytes(project.id, r);
        seen.add(key);
      }
    }
  }

  private copyReferences(sourceId: string, project: WorkspaceProject, stage: string) {
    const refs = projectReferences(project, project.images);
    if (!refs.length) return;
    const target = path.join(stage, 'references');
    fs.mkdirSync(target, { mode: 0o700 });
    for (const r of new Map(
      refs.map((item) => [JSON.stringify(item), item]),
    ).values()) {
      this.referenceBytes(sourceId, r);
      for (const [sha, size, extension] of [
        [r.sourceHash, r.sourceBytes, r.sourceFormat ?? 'png'],
        [r.uploadHash, r.uploadBytes, 'png'],
      ] as const)
        ProjectStore.immutable(
          path.join(target, `${sha}.${extension}`),
          this.referenceFile(sourceId, sha, size, extension),
        );
    }
    syncDirectory(target);
  }

  referenceImage(
    id: string,
    sceneId: string,
    purpose?: ImagePurpose,
    referenceId?: string,
    revision?: string,
  ): Uint8Array {
    const snapshot = this.readManifest(id);
    if (revision !== undefined) projectCheck(snapshot.revision === revision, 'PROJECT_CONFLICT');
    const draft = snapshot.project.scenes.find(
      (scene) => scene.id === sceneId,
    )?.draft;
    projectCheck(
      purpose === undefined ||
        purpose === 'reference' ||
        purpose === 'img2img' ||
        isInpaintPurpose(purpose),
    );
    if (referenceId !== undefined) {
      projectCheck(purpose === 'reference');
      projectId(referenceId);
      const selected =
        draft && sceneReferences(draft).find((r) => r.id === referenceId);
      projectCheck(selected, 'PROJECT_NOT_FOUND');
      return this.referenceBytes(id, selected);
    }
    const reference = purpose
      ? draft?.[purpose]
      : (draft?.reference ?? draft?.img2img);
    projectCheck(reference, 'PROJECT_NOT_FOUND');
    return this.referenceBytes(id, reference);
  }

  async importReference(
    id: string,
    revision: string,
    value: Uint8Array,
    purpose: ImagePurpose = 'reference',
    referenceTarget: string | undefined = undefined,
    inpaintScene?: ProjectContent['scenes'][number],
  ): Promise<ReferenceAsset> {
    projectId(id);
    projectHash(revision);
    projectCheck(
      value instanceof Uint8Array &&
        value.byteLength > 0 &&
        value.byteLength <= REFERENCE_LIMITS.sourceBytes,
    );
    projectCheck(
      purpose === 'reference' ||
        purpose === 'img2img' ||
        isInpaintPurpose(purpose),
    );
    const current = this.readManifest(id);
    projectCheck(current.revision === revision, 'PROJECT_CONFLICT');
    const scene = inpaintScene ?? current.project.scenes.find(
      (s) => s.id === current.project.selectedSceneId,
    )!;
    let referenceIndex = 0;
    if (referenceTarget !== undefined) {
      projectCheck(purpose === 'reference');
      const refs = sceneReferences(scene.draft);
      if (referenceTarget === 'append') {
        projectCheck(
          refs.length < REFERENCE_LIMITS.cards,
          'PROJECT_REFERENCE_COUNT',
        );
        referenceIndex = refs.length;
      } else {
        projectId(referenceTarget);
        referenceIndex = refs.findIndex((r) => r.id === referenceTarget);
        projectCheck(referenceIndex !== -1, 'PROJECT_NOT_FOUND');
      }
    }
    if (purpose === 'img2img') projectCheck(scene.draft.family === 'v5');
    if (isInpaintPurpose(purpose))
      projectCheck(scene.draft.model === 'nai-diffusion-3');
    const source = Uint8Array.from(value);
    const format = imageFormat(source);
    projectCheck(format);
    let upload: Buffer;
    let size: { width: number; height: number };
    try {
      if (format === 'png') validatePNGBytes(source);
      const decoded = sharp(Buffer.from(source), {
        limitInputPixels: REFERENCE_LIMITS.sourcePixels,
        animated: false,
      });
      const meta = await decoded.metadata();
      projectCheck(
        meta.format === format &&
          !!meta.width &&
          !!meta.height &&
          (meta.pages === undefined || meta.pages === 1),
      );
      const rotated = (meta.orientation ?? 0) >= 5;
      size =
        purpose !== 'reference'
          ? draftSize(scene.draft)
          : referenceSize(
              rotated ? meta.height! : meta.width!,
              rotated ? meta.width! : meta.height!,
            );
      // Upload is a separate centre-cropped derivative without PNG text chunks. Original bytes are retained unchanged.
      if (purpose === 'inpaintMask') {
        const original = scene.draft.inpaintSource;
        projectCheck(
          original &&
            format === 'png' &&
            meta.width === original.width &&
            meta.height === original.height &&
            size.width === original.width &&
            size.height === original.height &&
            !meta.orientation,
        );
        const pixels = await decoded
          .clone()
          .flatten({ background: '#000' })
          .greyscale()
          .threshold(128)
          .raw()
          .toBuffer();
        projectCheck(pixels.includes(255));
        upload = await sharp(pixels, { raw: { ...size, channels: 1 } })
          .png()
          .toBuffer();
      } else
        upload = await decoded
          .autoOrient()
          .resize({ ...size, fit: 'cover', position: 'centre' })
          .png()
          .toBuffer();
      validatePNGBytes(upload);
    } catch {
      throw new ProjectError('PROJECT_INPUT');
    }
    projectCheck(
      upload.length <= REFERENCE_LIMITS.uploadBytes,
      'PROJECT_IMAGE_TOO_LARGE',
    );
    projectCheck(
      this.readManifest(id).revision === revision,
      'PROJECT_CONFLICT',
    );
    projectCheck(
      !fs.existsSync(path.join(this.folder(id), 'write.lock')),
      'PROJECT_BUSY',
    );
    const asset: ReferenceAsset = {
      id: randomUUID(),
      ...(format !== 'png' ? { sourceFormat: format } : {}),
      sourceHash: hash(source),
      sourceBytes: source.length,
      uploadHash: hash(upload),
      uploadBytes: upload.length,
      ...size,
    };
    const provisional: WorkspaceProject = structuredClone(current.project);
    const target = provisional.scenes.find((s) => s.id === scene.id)!;
    if (inpaintScene) {
      projectCheck(isInpaintPurpose(purpose) && target);
      target.draft = structuredClone(inpaintScene.draft);
    }
    const { draft } = target;
    if (purpose === 'inpaintSource') delete draft.inpaintMask;
    if (isInpaintPurpose(purpose)) {
      if (purpose === 'inpaintSource') draft.inpaintSource = asset;
      else draft.inpaintMask = asset;
    } else if (purpose === 'img2img')
      draft.img2img = { ...asset, ...VARIATION_DEFAULTS };
    else {
      const references = sceneReferences(draft);
      references[referenceIndex] = {
        ...asset,
        role: 'character',
        strength: 1,
        preferSameOutfit: false,
      };
      setSceneReferences(draft, references);
    }
    projectCheck(remainingProjectBytes(provisional) >= 0, 'PROJECT_LIMIT');
    const folder = this.directory([id, 'references'], true);
    // Also bound orphan assets left by cancelled/unsaved imports. No automatic file deletion.
    const files = fs
      .readdirSync(folder)
      .filter((name) => /^[a-f0-9]{64}\.(?:png|webp|jpeg)$/.test(name));
    const missing = [
      [`${asset.sourceHash}.${format}`, source],
      [`${asset.uploadHash}.png`, upload],
    ].filter(([filename]) => !files.includes(filename as string));
    projectCheck(
      files.length + new Set(missing.map(([sha]) => sha)).size <= 360,
      'PROJECT_LIMIT',
    );
    const diskBytes = files.reduce((n, name) => {
      const st = fs.lstatSync(path.join(folder, name));
      projectCheck(st.isFile() && !st.isSymbolicLink(), 'PROJECT_CORRUPT');
      return n + st.size;
    }, 0);
    projectCheck(
      diskBytes +
        missing.reduce((n, [, bytes]) => n + (bytes as Uint8Array).length, 0) <=
        PROJECT_LIMITS.totalPNGBytes,
      'PROJECT_LIMIT',
    );
    ProjectStore.immutable(
      path.join(folder, `${asset.sourceHash}.${format}`),
      source,
    );
    ProjectStore.immutable(
      path.join(folder, `${asset.uploadHash}.png`),
      upload,
    );
    syncDirectory(folder);
    return asset;
  }

  history(id: string): string[] {
    return io(() => {
      this.folder(id);
      let directory: string;
      try {
        directory = this.directory([id, 'history']);
      } catch (error) {
        if (error instanceof ProjectError && error.code === 'PROJECT_NOT_FOUND')
          return [];
        throw error;
      }
      const files = fs
        .readdirSync(directory)
        .filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
        .sort();
      projectCheck(files.length <= 1000, 'PROJECT_LIMIT');
      return files.map((file) => file.slice(0, -5));
    });
  }

  copy(id: string, revision: string, content: unknown): ProjectSnapshot {
    return io(() => {
      const validated = validateProjectContent(content);
      projectHash(revision);
      const current = this.open(id); // Copies verify every referenced PNG, unlike metadata-only save.
      projectCheck(current.revision === revision, 'PROJECT_CONFLICT');
      return this.createSnapshot(
        validated,
        current.project.images,
        id,
        current.project.trashedImageIds,
        this.resultPicks(id),
      );
    });
  }

  recover(id: string, revision: string): ProjectSnapshot {
    return io(() => {
      projectHash(revision);
      this.folder(id);
      const file = path.join(
        this.directory([id, 'history']),
        `${revision}.json`,
      );
      const snapshot = this.readSnapshot(id, file);
      projectCheck(snapshot.revision === revision, 'PROJECT_CORRUPT');
      const { name, selectedSceneId, scenes, images } = snapshot.project;
      // Never overwrite a damaged/newer source. Recovery is an explicit new project copy.
      return this.createSnapshot(
        { name, selectedSceneId, scenes },
        images,
        id,
        snapshot.project.trashedImageIds,
      );
    });
  }
}
