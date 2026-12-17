/* eslint import/prefer-default-export: off, no-bitwise: off, no-restricted-syntax: off -- Ordered filesystem operations and POSIX open flags. */
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { imageFormat } from '../../workspaceReference';
import { BACKUP_RESOURCE_BYTES, validateBackupResources } from '../../workspaceBackup';
import type { BackupResources } from '../../workspaceBackup';
import {
  PROJECT_LIMITS,
  ProjectError,
  projectCheck,
  projectId,
  projectHash,
  projectReferences,
} from '../../workspaceProject';
import type { BackupProgressListener, WorkspaceProject, ProjectSnapshot } from '../../workspaceProject';
import { validatePNGBytes } from '../nai/imageResponse';
import { ProjectFiles, hash, io, read, syncDirectory, writeNew, checkedDirectory, checkFreeSpace, exists, publishDirectory } from './projectFiles';
import { ProjectManifests, parseJson, decode, encode } from './projectManifests';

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

export class ProjectBackups {
  constructor(
    private readonly files: ProjectFiles,
    private readonly manifests: ProjectManifests,
    private readonly readPickFile: (id: string) => Set<string>,
    private readonly resultPicks: (id: string) => string[],
    private readonly backupProgress?: BackupProgressListener,
  ) {}

  writeBackup(
    parent: string,
    id: string,
    revision: string,
    resources: BackupResources,
  ): string {
    return this.manifests.withRevision(id, revision, ({ project }, source) => {
      const directory = this.files.externalFolder(parent);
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
      publishDirectory(directory, name, (stage) => {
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
      const source = this.files.externalFolder(folder);
      const { project, resources, revision } = backupMetadata(source);
      backupAssets(project, source, this.backupProgress);
      return { project, resources, revision };
    });
  }

  restoreBackup(folder: string, expectedRevision: string): ProjectSnapshot {
    return io(() => {
      projectHash(expectedRevision);
      const source = this.files.externalFolder(folder);
      const backup = backupMetadata(source);
      projectCheck(backup.revision === expectedRevision, 'PROJECT_CONFLICT');
      const { backupId: id, picks } = backup;
      const project = { ...backup.project, id };
      const manifest = encode(project, true);
      const snapshot = { project, revision: hash(manifest) };
      const root = this.files.directory([], true);
      const trash = path.join(root, '.trash');
      if (exists(trash)) {
        checkedDirectory(trash);
        projectCheck(
          !exists(path.join(trash, id)) &&
            !exists(path.join(trash, `deleting-${id}`)),
          'PROJECT_BACKUP_TRASH_CONFLICT',
        );
      }
      if (exists(path.join(root, id))) {
        // Only our own intact, unchanged restore can be resumed after a partial resource import.
        return this.manifests.withRevision(id, snapshot.revision, (current, existing) => {
          const receipt = path.join(existing, 'backup-origin.v1');
          projectCheck(
            exists(receipt) &&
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
      publishDirectory(root, id, (stage) => {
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
}
