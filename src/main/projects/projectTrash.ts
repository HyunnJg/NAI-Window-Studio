/* eslint import/prefer-default-export: off, no-bitwise: off, no-restricted-syntax: off -- Ordered filesystem operations and POSIX open flags. */
import fs from 'fs';
import path from 'path';
import { ProjectError, projectCheck, projectId, projectReferences } from '../../workspaceProject';
import type { WorkspaceProject, ProjectListing, ResultTrashReport } from '../../workspaceProject';
import { validatePNGBytes } from '../nai/imageResponse';
import { ProjectFiles, hash, io, read, syncDirectory, writeNew, exists } from './projectFiles';
import { ProjectManifests } from './projectManifests';

export class ProjectTrash {
  constructor(
    private readonly files: ProjectFiles,
    private readonly manifests: ProjectManifests,
  ) {}

  listTrash(): ProjectListing[] {
    return io(() => {
      let root: string;
      try {
        root = this.files.directory(['.trash']);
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
          return this.manifests.listing(id, this.files.directory(['.trash', id]));
        } catch (error) {
          return {
            id,
            error: error instanceof ProjectError ? error.code : 'PROJECT_IO',
          } as ProjectListing;
        }
      });
    });
  }

  trashProject(id: string): void {
    io(() => {
      const folder = this.files.folder(id);
      const trash = this.files.directory(['.trash'], true);
      projectCheck(
        fs
          .readdirSync(trash)
          .filter((name) => /^(?:deleting-)?[a-f0-9-]{36}$/.test(name)).length <
          1000,
        'PROJECT_LIMIT',
      );
      projectCheck(
        !exists(path.join(trash, `deleting-${id}`)),
        'PROJECT_CONFLICT',
      );
      const destination = path.join(trash, id);
      projectCheck(!exists(destination), 'PROJECT_CONFLICT');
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
        syncDirectory(this.files.directory([]));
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
      const trash = this.files.directory(['.trash']);
      const stagedName = `deleting-${id}`;
      const staged = path.join(trash, stagedName);
      if (!exists(staged)) {
        const source = this.files.directory(['.trash', id]);
        fs.renameSync(source, staged);
        syncDirectory(trash);
      } else {
        projectCheck(
          !exists(path.join(trash, id)),
          'PROJECT_CONFLICT',
        );
      }
      // After a crash or partial removal the row can finish deletion, never restore a partial project.
      fs.rmSync(this.files.directory(['.trash', stagedName]), { recursive: true });
      syncDirectory(trash);
    });
  }

  restoreProject(id: string): void {
    io(() => {
      projectId(id);
      const source = this.files.directory(['.trash', id]);
      const root = this.files.directory([]);
      projectCheck(
        fs.readdirSync(root).filter((name) => /^[a-f0-9-]{36}$/.test(name))
          .length < 1000,
        'PROJECT_LIMIT',
      );
      const destination = path.join(root, id);
      projectCheck(!exists(destination), 'PROJECT_CONFLICT');
      // Preserve any crash-left lock and every original byte. Opening will verify the data separately.
      fs.renameSync(source, destination);
      syncDirectory(root);
      syncDirectory(this.files.directory(['.trash']));
    });
  }

  emptyResultTrash(id: string, revision: string, confirmed: boolean) {
    projectCheck(confirmed === true);
    return this.manifests.withRevision(id, revision, (current, folder, previous) => {
      const hidden = new Set(current.project.trashedImageIds);
      const snapshot = hidden.size
        ? this.manifests.commit(current, folder, previous, {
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
    const directory = this.files.directory([id, 'images']);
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
    const history = this.files.directory([id, 'history']);
    const entries = fs.readdirSync(history, { withFileTypes: true });
    projectCheck(entries.length <= 1000, 'PROJECT_HISTORY_LIMIT');
    for (const entry of entries) {
      projectCheck(
        entry.isFile() && /^[0-9a-f]{64}\.json$/.test(entry.name),
        'PROJECT_CORRUPT',
      );
      const snapshot = this.manifests.readSnapshot(
        id,
        path.join(history, entry.name),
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
        const size = ProjectTrash.unlinkOrphanResult(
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
}
