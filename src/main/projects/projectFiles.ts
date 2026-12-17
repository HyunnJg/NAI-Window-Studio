/* eslint import/prefer-default-export: off, no-bitwise: off, no-restricted-syntax: off -- Ordered filesystem operations and POSIX open flags. */
import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { PROJECT_LIMITS, ProjectError, projectCheck, projectId } from '../../workspaceProject';

export const hash = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
export function io<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    throw error instanceof ProjectError
      ? error
      : new ProjectError('PROJECT_IO');
  }
}
// Read one bounded regular file through the same fd. Never follow a final symlink/FIFO.
export function read(file: string, limit: number, singleLink = false): Uint8Array {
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
export function syncDirectory(directory: string) {
  if (process.platform === 'win32') return;
  const fd = fs.openSync(directory, fs.constants.O_RDONLY);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
export function writeNew(file: string, bytes: Uint8Array) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
export function checkedDirectory(folder: string) {
  const stat = fs.lstatSync(folder);
  projectCheck(stat.isDirectory() && !stat.isSymbolicLink(), 'PROJECT_CORRUPT');
  return folder;
}

export function checkFreeSpace(target: string, required: number) {
  let space: fs.StatsFs | undefined;
  try {
    space = fs.statfsSync(target);
  } catch {
    // Some mounts cannot report free space. Actual writes still handle ENOSPC.
  }
  if (space && space.bsize > 0 && space.bavail >= 0)
    projectCheck(space.bavail * space.bsize >= required, 'PROJECT_DISK_FULL');
}

export function immutable(file: string, bytes: Uint8Array) {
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

export function exists(file: string): boolean {
  try {
    fs.lstatSync(file);
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return false;
    throw error;
  }
}

export function publishDirectory(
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
    projectCheck(!exists(destination), 'PROJECT_CONFLICT');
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

export class ProjectFiles {
  constructor(private readonly profile: string) {
    projectCheck(path.isAbsolute(profile));
  }

  directory(parts: string[], create = false): string {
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

  folder(id: string, create = false) {
    projectId(id);
    return this.directory([id], create);
  }

  externalFolder(folder: string) {
    projectCheck(typeof folder === 'string' && path.isAbsolute(folder));
    const directory = fs.realpathSync(checkedDirectory(folder));
    const profile = exists(this.profile)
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
}
