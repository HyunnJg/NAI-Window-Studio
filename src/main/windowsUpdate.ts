import fs from 'fs';
import path from 'path';
import { createHash, type KeyObject } from 'crypto';
import { isNewer, type UpdateTransfer } from '../studioUpdates';
import {
  manifestName,
  maxManifest,
  validateManifest,
  type SignedUpdate,
} from './signedUpdate';

export type Download = (
  url: string,
  signal: AbortSignal,
  receive: (data: Buffer) => void,
) => Promise<void>;
interface Options {
  folder: string;
  current: string;
  download: Download;
  key?: KeyObject;
  busy: () => boolean;
  approve: (version: string) => Promise<boolean>;
  prepare: (
    file: string,
    digest: string,
  ) => Promise<(install: boolean) => void>;
  quit: () => void;
}
function regular(file: string, limit: number) {
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.size > limit) throw Error('Invalid update file');
  return info.size;
}

export class WindowsUpdate {
  private state: UpdateTransfer = { phase: 'idle' };

  private active?: AbortController;

  private setup: string;

  private part: string;

  private manifest: string;

  private pending: string;

  constructor(private options: Options) {
    const { folder } = options;
    this.setup = path.join(folder, 'setup.exe');
    this.part = path.join(folder, 'setup.part');
    this.manifest = path.join(folder, manifestName);
    this.pending = path.join(folder, 'installing');
    try {
      if (!fs.existsSync(folder)) return;
      this.assertDirectory();
      if (fs.existsSync(this.part) || !fs.existsSync(this.manifest)) {
        if (fs.existsSync(this.part) || fs.existsSync(this.pending))
          this.state = { phase: 'failed', problem: 'interrupted' };
        this.clear();
        return;
      }
      const { version } = this.readCached();
      this.state = {
        phase: 'ready',
        version,
        ...(fs.existsSync(this.pending) && { problem: 'install' as const }),
      };
    } catch {
      try {
        this.clear();
      } catch {
        this.state = { phase: 'failed', problem: 'storage' };
      }
    }
  }

  private assertDirectory() {
    if (!fs.lstatSync(this.options.folder).isDirectory())
      throw Error('Invalid update directory');
  }

  private clear() {
    this.assertDirectory();
    [
      this.part,
      this.setup,
      this.pending,
      this.manifest,
      path.join(this.options.folder, 'StudioUpdate.exe'),
    ].forEach((file) => fs.rmSync(file, { force: true }));
  }

  private readCached(version?: string) {
    this.assertDirectory();
    regular(this.manifest, maxManifest);
    const info = validateManifest(
      fs.readFileSync(this.manifest),
      this.options.current,
      version,
      this.options.key,
    );
    if (regular(this.setup, info.size) !== info.size)
      throw Error('Incomplete installer');
    return info;
  }

  status(): UpdateTransfer {
    return { ...this.state };
  }

  cancel() {
    this.active?.abort();
  }

  async download(version: string) {
    const { folder, current, download, key } = this.options;
    if (
      this.active ||
      this.state.phase === 'installing' ||
      !isNewer(current, version) ||
      (this.state.phase === 'ready' && !isNewer(this.state.version!, version))
    )
      return;
    const control = new AbortController();
    this.active = control;
    const { signal } = control;
    this.state = { phase: 'downloading', version, received: 0 };
    const base = `https://github.com/HyunnJg/NAI-Window-Studio/releases/download/v${
      version
    }/`;
    let problem: UpdateTransfer['problem'] = 'network';
    try {
      const chunks: Buffer[] = [];
      let length = 0;
      await download(base + manifestName, signal, (chunk) => {
        length += chunk.length;
        if (length > maxManifest) {
          problem = 'invalid';
          throw Error('Oversized metadata');
        }
        chunks.push(chunk);
      });
      signal.throwIfAborted();
      problem = 'invalid';
      const info = validateManifest(
        Buffer.concat(chunks),
        current,
        version,
        key,
      );
      problem = 'storage';
      fs.mkdirSync(folder, { recursive: true });
      this.clear();
      const file = fs.openSync(this.part, 'wx');
      try {
        const hash = createHash('sha256');
        let received = 0;
        this.state.size = info.size;
        problem = 'network';
        await download(base + info.name, signal, (chunk) => {
          signal.throwIfAborted();
          received += chunk.length;
          if (received > info.size) {
            problem = 'invalid';
            throw Error('Oversized installer');
          }
          problem = 'storage';
          if (fs.writeSync(file, chunk) !== chunk.length)
            throw Error('Incomplete write');
          hash.update(chunk);
          this.state.received = received;
          problem = 'network';
        });
        signal.throwIfAborted();
        problem = 'invalid';
        if (received !== info.size || hash.digest('hex') !== info.sha256)
          throw Error('Installer mismatch');
        problem = 'storage';
        fs.fsyncSync(file);
      } finally {
        fs.closeSync(file);
      }
      fs.writeFileSync(this.manifest, JSON.stringify(info), { flag: 'wx' });
      fs.renameSync(this.part, this.setup);
      this.state = { phase: 'ready', version };
    } catch {
      this.state = signal.aborted
        ? { phase: 'idle', problem: 'cancelled' }
        : { phase: 'failed', version, problem };
      try {
        if (fs.existsSync(folder)) this.clear();
      } catch {
        this.state.problem = 'storage';
      }
    } finally {
      this.active = undefined;
    }
  }

  async install(version: string) {
    if (this.state.phase !== 'ready' || this.state.version !== version) return;
    const { busy, approve, prepare, quit } = this.options;
    this.state = { phase: 'installing', version };
    let start: ((install: boolean) => void) | undefined;
    try {
      if (busy()) {
        this.state = { phase: 'ready', version, problem: 'busy' };
        return;
      }
      if (!(await approve(version))) {
        this.state = { phase: 'ready', version };
        return;
      }
      let info: SignedUpdate;
      try {
        info = this.readCached(version);
      } catch {
        this.state = { phase: 'failed', version, problem: 'invalid' };
        this.clear();
        return;
      }
      // The helper holds a read lock from the final digest check through NSIS exit.
      start = await prepare(this.setup, info.sha256);
      if (busy()) {
        this.state = { phase: 'ready', version, problem: 'busy' };
        return;
      }
      fs.rmSync(this.pending, { force: true });
      fs.writeFileSync(this.pending, version, { flag: 'wx' });
      const install = start;
      start = undefined;
      install(true);
      quit();
    } catch {
      this.state = { phase: 'failed', version, problem: 'install' };
    } finally {
      start?.(false);
    }
  }
}
