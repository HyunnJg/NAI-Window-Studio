/* eslint import/prefer-default-export: off, no-bitwise: off, no-restricted-syntax: off -- Ordered filesystem operations and POSIX open flags. */
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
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
  validateImageInput,
  requiredProjectVersion,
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
} from '../../workspaceProject';
import { IMAGE_RESPONSE_LIMITS, validatePNGBytes } from '../nai/imageResponse';
import { editToolNames, type EditTool } from '../../directorTools';
import { checkAction, checkedThread, conversationBytes } from '../vibeThreadValidation';
import type { VibeThread, ThreadChange } from '../../vibeThread';
import { ProjectFiles, hash, io, read, syncDirectory, writeNew, checkFreeSpace, exists, publishDirectory, immutable } from './projectFiles';
import { ProjectManifests, parseJson, encode } from './projectManifests';
import { ProjectAssets } from './projectAssets';
import { ProjectTrash } from './projectTrash';
import { ProjectBackups } from './projectBackups';

export class ProjectStore {
  private readonly files: ProjectFiles;
  private readonly manifests: ProjectManifests;
  private readonly assets: ProjectAssets;
  private readonly trash: ProjectTrash;
  private readonly backups: ProjectBackups;

  constructor(profile: string, backupProgress?: BackupProgressListener) {
    this.files = new ProjectFiles(profile);
    this.manifests = new ProjectManifests(this.files);
    this.assets = new ProjectAssets(this.files, this.manifests);
    this.trash = new ProjectTrash(this.files, this.manifests);
    this.backups = new ProjectBackups(
      this.files, this.manifests, id => this.readPickFile(id), id => this.resultPicks(id), backupProgress,
    );
  }

  private readSnapshot(id: string, file: string): ProjectSnapshot {
    const snapshot = this.manifests.readSnapshot(id, file);
    this.assets.verifyImages(snapshot.project);
    this.assets.verifyReferences(snapshot.project);
    return snapshot;
  }

  list(): ProjectListing[] {
    return io(() => {
      let root: string;
      try {
        root = this.files.directory([]);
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
          return this.manifests.listing(id, this.files.folder(id));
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
    return this.trash.listTrash();
  }

  writeBackup(
    parent: string,
    id: string,
    revision: string,
    resources: BackupResources,
  ): string {
    return this.backups.writeBackup(parent, id, revision, resources);
  }

  readBackup(folder: string): {
    project: WorkspaceProject;
    resources: BackupResources;
    revision: string;
  } {
    return this.backups.readBackup(folder);
  }

  restoreBackup(folder: string, expectedRevision: string): ProjectSnapshot {
    return this.backups.restoreBackup(folder, expectedRevision);
  }

  trashProject(id: string): void {
    return this.trash.trashProject(id);
  }

  purgeProject(id: string, confirmed: boolean): void {
    return this.trash.purgeProject(id, confirmed);
  }

  restoreProject(id: string): void {
    return this.trash.restoreProject(id);
  }

  emptyResultTrash(id: string, revision: string, confirmed: boolean) {
    return this.trash.emptyResultTrash(id, revision, confirmed);
  }

  history(id: string): string[] {
    return this.manifests.history(id);
  }

  readManifest(id: string): ProjectSnapshot {
    return this.manifests.readManifest(id);
  }

  image(id: string, imageId: string, revision?: string): Uint8Array {
    return this.assets.image(id, imageId, revision);
  }

  readPNG(id: string, sha256: string): Uint8Array {
    return this.assets.readPNG(id, sha256);
  }

  referenceBytes(id: string, value: unknown): Uint8Array {
    return this.assets.referenceBytes(id, value);
  }

  referenceImage(
    id: string,
    sceneId: string,
    purpose?: ImagePurpose,
    referenceId?: string,
    revision?: string,
  ): Uint8Array {
    return this.assets.referenceImage(id, sceneId, purpose, referenceId, revision);
  }

  importReference(
    id: string,
    revision: string,
    value: Uint8Array,
    purpose: ImagePurpose = 'reference',
    referenceTarget: string | undefined = undefined,
    inpaintScene?: ProjectContent['scenes'][number],
  ): Promise<ReferenceAsset> {
    return this.assets.importReference(id, revision, value, purpose, referenceTarget, inpaintScene);
  }

  private readThreads(id: string): VibeThread[] {
    const file = path.join(this.files.folder(id), 'vibe-threads.v1.json');
    if (!exists(file)) return [];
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
    return this.manifests.withRevision(id, revision, (_snapshot, folder) => {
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
        if (exists(temporary)) fs.unlinkSync(temporary);
      }
      return threads;
    });
  }

  private readPickFile(id: string): Set<string> {
    const file = path.join(this.files.folder(id), 'result-picks.v1.json');
    if (!exists(file)) return new Set();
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
    return this.manifests.withRevision(id, revision, ({ project }, folder) => {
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
        if (exists(temporary)) fs.unlinkSync(temporary);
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
    return this.manifests.update(id, revision, (current) => {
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
      this.readSnapshot(id, path.join(this.files.folder(id), 'project.json')),
    );
  }

  private createSnapshot(
    content: ProjectContent,
    images: WorkspaceProject['images'],
    sourceId?: string,
    trashedImageIds?: string[],
    copiedPicks: string[] = [],
  ): ProjectSnapshot {
    const root = this.files.directory([], true);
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
    publishDirectory(root, id, stage => {
      fs.mkdirSync(path.join(stage, 'images'), { mode: 0o700 });
      if (sourceId) {
        checkFreeSpace(stage, copyAssetBytes(content, images) + bytes.length + (copiedPicks.length ? picks.length : 0));
        this.assets.copyReferences(sourceId, project, stage);
        for (const image of images) {
          const original = this.readPNG(sourceId, image.sha256);
          projectCheck(original.length === image.pngBytes, 'PROJECT_CORRUPT');
          immutable(path.join(stage, 'images', image.sha256 + '.png'), original);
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

  save(id: string, revision: string, content: unknown): ProjectSnapshot {
    const validated = validateProjectContent(content);
    return this.manifests.update(id, revision, (current) => {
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
      !fs.existsSync(path.join(this.files.folder(id), 'write.lock')),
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
    return this.manifests.update(id, revision, (current, folder) => {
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
      this.files.directory([id, 'images'], true);
      immutable(path.join(folder, 'images', `${sha256}.png`), png);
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
      return this.manifests.update(id, revision, (current, folder) => {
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
        this.files.directory([id, 'images'], true);
        for (const [index, image] of records.entries())
          immutable(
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
      this.files.folder(id);
      const file = path.join(
        this.files.directory([id, 'history']),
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
