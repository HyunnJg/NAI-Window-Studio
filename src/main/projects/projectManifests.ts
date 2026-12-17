/* eslint import/prefer-default-export: off, no-bitwise: off, no-restricted-syntax: off -- Ordered filesystem operations and POSIX open flags. */
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import {
  PROJECT_LIMITS,
  ProjectError,
  projectCheck,
  projectHash,
  validateWorkspaceProject,
} from '../../workspaceProject';
import type { WorkspaceProject, ProjectSnapshot, ProjectListing } from '../../workspaceProject';
import { ProjectFiles, hash, io, read, syncDirectory, writeNew, immutable } from './projectFiles';

export function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new ProjectError('PROJECT_CORRUPT');
  }
}
export function decode(bytes: Uint8Array): WorkspaceProject {
  return validateWorkspaceProject(parseJson(bytes));
}
export function encode(project: WorkspaceProject, allowCompact = false) {
  const valid = validateWorkspaceProject(project);
  let bytes = Buffer.from(`${JSON.stringify(valid, null, 2)}\n`);
  // Existing compact manifests may fit the read limit only without indentation.
  if (allowCompact && bytes.length > PROJECT_LIMITS.jsonBytes)
    bytes = Buffer.from(JSON.stringify(valid));
  projectCheck(bytes.length <= PROJECT_LIMITS.jsonBytes, 'PROJECT_LIMIT');
  return Uint8Array.from(bytes);
}

// Metadata operations do not touch PNGs. Full opens verify assets in ProjectStore.
export class ProjectManifests {
  constructor(private readonly files: ProjectFiles) {}

  readSnapshot(
    id: string,
    file: string,
  ): ProjectSnapshot {
    const bytes = read(file, PROJECT_LIMITS.jsonBytes);
    const project = decode(bytes);
    projectCheck(project.id === id, 'PROJECT_CORRUPT');
    return { project, revision: hash(bytes) };
  }

  listing(id: string, folder: string): ProjectListing {
    const file = path.join(folder, 'project.json');
    const { project, revision } = this.readSnapshot(id, file);
    const picks = fs.lstatSync(path.join(folder, 'result-picks.v1.json'), { throwIfNoEntry: false });
    return {
      id, name: project.name, revision,
      modifiedAt: Math.max(fs.lstatSync(file).mtimeMs, picks?.isFile() ? picks.mtimeMs : 0),
      resultCount: project.images.length,
    };
  }

  // Internal metadata read: validate the manifest, but leave PNG verification to the requested operation.
  readManifest(id: string): ProjectSnapshot {
    return io(() =>
      this.readSnapshot(id, path.join(this.files.folder(id), 'project.json')),
    );
  }

  // The same project lock covers the revision check, atomic replacement and any asset sweep.
  withRevision<T>(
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
      const folder = this.files.folder(id);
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

  commit(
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
    const history = this.files.directory([id, 'history'], true);
    immutable(path.join(history, `${revision}.json`), previous);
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

  update(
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

  history(id: string): string[] {
    return io(() => {
      this.files.folder(id);
      let directory: string;
      try {
        directory = this.files.directory([id, 'history']);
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
}
