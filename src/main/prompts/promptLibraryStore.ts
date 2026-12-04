/* eslint import/prefer-default-export: off, no-bitwise: off, no-await-in-loop: off -- Bounded sequential reads with explicit native flags. */
import { constants } from 'fs';
import * as fs from 'fs/promises';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import { isDeepStrictEqual } from 'util';
import {
  LibraryError,
  libraryCheck,
  libraryId,
  validatePreset,
  LIBRARY_LIMITS,
} from '../../promptLibrary';
import type {
  LibrarySnapshot,
  PresetContent,
  PromptPreset,
} from '../../promptLibrary';

const digest = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
export class PromptLibraryStore {
  private readonly directory: string;

  private readonly file: string;

  private tail: Promise<unknown> = Promise.resolve();

  constructor(profile: string) {
    this.directory = path.join(profile, 'prompt-library');
    this.file = path.join(this.directory, 'library.v1.json');
  }

  private async load(): Promise<LibrarySnapshot> {
    try {
      await fs.mkdir(this.directory, { mode: 0o700 });
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error;
    }
    const directory = await fs.lstat(this.directory);
    libraryCheck(
      directory.isDirectory() && !directory.isSymbolicLink(),
      'LIBRARY_CORRUPT',
    );
    let before;
    try {
      before = await fs.lstat(this.file);
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT')
        return { revision: digest(Buffer.alloc(0)), entries: [] };
      throw error;
    }
    libraryCheck(
      before.isFile() && !before.isSymbolicLink(),
      'LIBRARY_CORRUPT',
    );
    let handle;
    try {
      handle = await fs.open(
        this.file,
        constants.O_RDONLY |
          (constants.O_NOFOLLOW || 0) |
          (constants.O_NONBLOCK || 0),
      );
    } catch (error) {
      throw new LibraryError('LIBRARY_CORRUPT');
    }
    try {
      const stat = await handle.stat();
      libraryCheck(
        before.isFile() &&
          !before.isSymbolicLink() &&
          stat.isFile() &&
          before.ino === stat.ino &&
          before.dev === stat.dev &&
          stat.size <= LIBRARY_LIMITS.bytes,
        'LIBRARY_CORRUPT',
      );
      const bytes = Buffer.alloc(stat.size + 1);
      let size = 0;
      while (size < bytes.length) {
        const r = await handle.read(bytes, size, bytes.length - size, size);
        if (!r.bytesRead) break;
        size += r.bytesRead;
      }
      libraryCheck(size === stat.size, 'LIBRARY_CORRUPT');
      const body = bytes.subarray(0, size);
      let parsed;
      try {
        parsed = JSON.parse(
          new TextDecoder('utf-8', { fatal: true }).decode(body),
        );
      } catch {
        throw new LibraryError('LIBRARY_CORRUPT');
      }
      libraryCheck(
        parsed && parsed.format === 'sdstudio-prompt-library',
        'LIBRARY_CORRUPT',
      );
      libraryCheck(parsed.version === 1, 'LIBRARY_VERSION');
      libraryCheck(
        Object.keys(parsed).length === 3 &&
          Array.isArray(parsed.entries) &&
          parsed.entries.length <= LIBRARY_LIMITS.entries,
        'LIBRARY_CORRUPT',
      );
      const ids = new Set();
      parsed.entries.forEach((p: PromptPreset) => {
        try {
          validatePreset(p, true);
        } catch {
          throw new LibraryError('LIBRARY_CORRUPT');
        }
        libraryCheck(!ids.has(p.id), 'LIBRARY_CORRUPT');
        ids.add(p.id);
      });
      return { revision: digest(body), entries: parsed.entries };
    } finally {
      await handle.close();
    }
  }

  private serial<T>(action: () => Promise<T>): Promise<T> {
    const task = this.tail.then(action);
    this.tail = task.catch(() => undefined);
    return task;
  }

  read() {
    return this.serial(() => this.load());
  }

  private async writeEntries(
    revision: string,
    entries: PromptPreset[],
    beforeCommit?: () => Promise<void>,
  ) {
    libraryCheck(entries.length <= LIBRARY_LIMITS.entries, 'LIBRARY_LIMIT');
    const body = Buffer.from(
      JSON.stringify({
        format: 'sdstudio-prompt-library',
        version: 1,
        entries,
      }),
    );
    libraryCheck(body.length <= LIBRARY_LIMITS.bytes, 'LIBRARY_LIMIT');
    const temporary = path.join(this.directory, `.${randomUUID()}.tmp`);
    let created = false;
    try {
      const file = await fs.open(temporary, 'wx', 0o600);
      created = true;
      try {
        await file.writeFile(body);
        await file.sync();
      } finally {
        await file.close();
      }
      if (beforeCommit) {
        libraryCheck(
          (await this.load()).revision === revision,
          'LIBRARY_CONFLICT',
        );
        await beforeCommit();
      }
      libraryCheck(
        (await this.load()).revision === revision,
        'LIBRARY_CONFLICT',
      );
      await fs.rename(temporary, this.file);
      created = false;
      if (process.platform !== 'win32') {
        const dir = await fs.open(this.directory, 'r');
        try {
          await dir.sync();
        } finally {
          await dir.close();
        }
      }
      return { revision: digest(body), entries };
    } finally {
      if (created) await fs.unlink(temporary).catch(() => undefined);
    }
  }

  private change(revision: string, action: (entries: PromptPreset[]) => void) {
    return this.serial(async () => {
      libraryCheck(
        typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision),
      );
      const previous = await this.load();
      libraryCheck(previous.revision === revision, 'LIBRARY_CONFLICT');
      const entries = structuredClone(previous.entries);
      action(entries);
      return this.writeEntries(revision, entries);
    });
  }

  importBackupPresets(
    presets: PromptPreset[],
    beforeCommit?: () => Promise<void>,
  ): Promise<LibrarySnapshot> {
    return this.serial(async () => {
      libraryCheck(Array.isArray(presets));
      libraryCheck(presets.length <= LIBRARY_LIMITS.entries, 'LIBRARY_LIMIT');
      const previous = await this.load();
      const named = new Map(previous.entries.map((entry) => [entry.id, entry]));
      const additions: PromptPreset[] = [];
      Array.from(presets).forEach((item) => {
        const preset = validatePreset(item, true) as PromptPreset;
        libraryCheck(!preset.deleted);
        const existing = named.get(preset.id);
        if (existing) {
          libraryCheck(isDeepStrictEqual(existing, preset), 'LIBRARY_CONFLICT');
        } else {
          named.set(preset.id, preset);
          additions.push(preset);
        }
      });
      if (!additions.length) {
        if (beforeCommit) await beforeCommit();
        return previous;
      }
      return this.writeEntries(
        previous.revision,
        [...previous.entries, ...additions],
        beforeCommit,
      );
    });
  }

  save(revision: string, content: PresetContent, id?: string) {
    const valid = validatePreset(content) as PresetContent;
    if (id !== undefined) libraryId(id);
    return this.change(revision, (entries) => {
      if (id) {
        const index = entries.findIndex((p) => p.id === id);
        libraryCheck(
          index >= 0 &&
            !entries[index].deleted &&
            entries[index].kind === valid.kind,
        );
        entries[index] = { ...valid, id, deleted: false };
      } else entries.push({ ...valid, id: randomUUID(), deleted: false });
    });
  }

  private targets(ids: string | string[]) {
    const list = Array.isArray(ids) ? ids : [ids];
    libraryCheck(list.length > 0 && list.length <= LIBRARY_LIMITS.entries);
    list.forEach(libraryId);
    return new Set(list);
  }

  setDeleted(revision: string, ids: string | string[], deleted: boolean) {
    const targets = this.targets(ids);
    libraryCheck(typeof deleted === 'boolean');
    return this.change(revision, (entries) => {
      const found = entries.filter(entry => targets.has(entry.id));
      libraryCheck(found.length === targets.size);
      found.forEach(p => { p.deleted = deleted; });
    });
  }

  remove(revision: string, ids: string | string[], source?: 'active') {
    libraryCheck(source === undefined || source === 'active');
    const targets = this.targets(ids);
    return this.change(revision, (entries) => {
      libraryCheck(entries.filter(p => p.deleted === (source !== 'active') && targets.has(p.id)).length === targets.size);
      entries.splice(0, entries.length, ...entries.filter(p => !targets.has(p.id)));
    });
  }
}
