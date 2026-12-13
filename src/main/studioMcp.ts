import { createHash, randomBytes, randomUUID } from 'crypto';
import fs from 'fs';
import net from 'node:net';
import path from 'path';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';

const sessionFilename = 'studio-mcp-session.json';

export type StudioMcpCheck = 'disabled' | 'helper' | 'session' | 'unavailable' | 'save' | 'ready';
export type StudioMcpActivity = { lastRequestAt?: number; remainingShots: number };
export type StudioMcpSettings = StudioMcpActivity & { enabled: boolean; config: string };

// Test the current local pipe and renderer. Never connect to an address supplied by a file.
async function checkWorkspace(helper: string, file: string, pipe: string, secret: string, session: string): Promise<StudioMcpCheck> {
  if (!fs.statSync(helper, { throwIfNoEntry: false })?.isFile()) return 'helper';
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 4096 ||
        fs.readFileSync(file, 'utf8') !== JSON.stringify({ pipe, secret })) return 'session';
  } catch { return 'session'; }
  return new Promise(resolve => {
    const socket = net.connect({ path: pipe });
    const timeout = setTimeout(() => socket.destroy(), 3500);
    let result = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(JSON.stringify({
      name: 'workspace_status', args: {}, secret, check: session,
    }) + '\n'));
    socket.on('data', chunk => {
      result += chunk;
      if (result.length > 16) socket.destroy();
    });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      clearTimeout(timeout);
      resolve(result === 'ready' || result === 'save' ? result : 'unavailable');
    });
  });
}

function privateLinuxDirectory(directory: string) {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  return stat?.isDirectory() && stat.uid === process.getuid!() && (stat.mode & 0o777) === 0o700;
}

function linuxSocketDirectories(profile: string) {
  const key = createHash('sha256').update(path.resolve(profile)).digest('hex').slice(0, 20);
  const name = `nws-${process.getuid!()}-${key}`;
  const fallback = path.join('/tmp', name);
  const runtime = process.env.XDG_RUNTIME_DIR;
  if (runtime && path.isAbsolute(runtime) && privateLinuxDirectory(runtime)) {
    const preferred = path.join(runtime, name);
    if (Buffer.byteLength(path.join(preferred, 'mcp.sock')) <= 107 && preferred !== fallback)
      return [preferred, fallback];
  }
  return [fallback];
}

function studioPipeName(profile: string) {
  if (process.platform !== 'linux') return '\\\\.\\pipe\\nai-window-studio-' + randomUUID();
  const [directory] = linuxSocketDirectories(profile);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!privateLinuxDirectory(directory)) throw Error('Private Studio MCP directory unavailable');
  return path.join(directory, 'mcp.sock');
}

export function clearStudioMcpSession(directory: string) {
  try {
    fs.rmSync(path.join(directory, sessionFilename), { force: true });
    if (process.platform === 'linux') {
      for (const folder of linuxSocketDirectories(directory)) {
        if (!privateLinuxDirectory(folder)) continue;
        const socket = path.join(folder, 'mcp.sock');
        const stat = fs.lstatSync(socket, { throwIfNoEntry: false });
        if (stat?.isSocket() && stat.uid === process.getuid!()) fs.unlinkSync(socket);
        if (!fs.readdirSync(folder).length) fs.rmdirSync(folder);
      }
    }
  } catch {
    // An inaccessible descriptor must not prevent opening or closing the workspace.
    console.warn('Could not remove the inactive Studio MCP session file.');
  }
}

export function registerStudioMcp(ipc: IpcMain, directory: string, helper: string,
  getWindow: () => BrowserWindow | null, trusted: (e: IpcMainInvokeEvent) => boolean,
  pipeName = () => studioPipeName(directory)) {
  const file = path.join(directory, sessionFilename);
  let server: net.Server | undefined;
  let owner: WebContents | undefined;
  let session = '';
  let remaining = 0;
  let lastRequestAt: number | undefined;
  let descriptor: { pipe: string; secret: string } | undefined;
  let checking: Promise<StudioMcpCheck> | undefined;
  let plan: { id: string; projectId: string; count: number } | undefined;
  const waiting = new Map<string, { socket: net.Socket; name: string; check: boolean }>();
  const sockets = new Set<net.Socket>();
  function close() {
    if (!server) return;
    owner?.removeListener('did-start-navigation', close);
    owner?.removeListener('destroyed', close);
    owner = undefined;
    server.close();
    server = undefined;
    session = '';
    plan = undefined;
    remaining = 0;
    lastRequestAt = undefined;
    descriptor = undefined;
    checking = undefined;
    for (const socket of sockets) socket.destroy();
    waiting.clear();
    clearStudioMcpSession(directory);
  }
  function recordActivity(target: BrowserWindow) {
    lastRequestAt = Date.now();
    target.webContents.send('studio-mcp-activity', { lastRequestAt, remainingShots: remaining });
  }
  function status(): StudioMcpSettings {
    const config = JSON.stringify({ mcpServers: { 'nai-window-studio': {
      command: process.execPath, args: [helper, file], env: { ELECTRON_RUN_AS_NODE: '1' },
    } } }, null, 2);
    return { enabled: !!session, lastRequestAt, remainingShots: remaining, config };
  }
  ipc.handle('studio-mcp-check', async (event): Promise<StudioMcpCheck> => {
    if (!trusted(event)) throw Error('Unavailable');
    if (!session || !descriptor || owner !== event.sender) return 'disabled';
    const current = session;
    checking ??= checkWorkspace(helper, file, descriptor.pipe, descriptor.secret, current)
      .catch(() => 'unavailable' as const)
      .finally(() => { if (current === session) checking = undefined; });
    const result = await checking;
    return current === session ? result : 'disabled';
  });
  ipc.handle('studio-mcp-settings', async (event, enabled?: boolean) => {
    if (!trusted(event)) throw Error('Unavailable');
    if (enabled === false) close();
    if (enabled === true && !server) {
      const secret = randomBytes(32).toString('hex');
      const pipe = pipeName();
      const local = net.createServer(socket => {
        sockets.add(socket);
        const id = randomUUID();
        socket.on('error', () => socket.destroy());
        socket.on('close', () => { sockets.delete(socket); waiting.delete(id); });
        socket.setTimeout(30000, () => socket.destroy());
        let line = '';
        socket.setEncoding('utf8');
        socket.on('data', chunk => {
          line += chunk;
          if (line.length > 16384) { socket.destroy(); return; }
          if (!line.includes('\n')) return;
          socket.pause();
          try {
            const request = JSON.parse(line);
            const target = getWindow();
            if (server !== local || request.secret !== secret || !session || !target || target.isDestroyed() ||
                !['workspace_status', 'prepare_shots', 'start_shots', 'stop_shots'].includes(request.name) ||
                target.webContents !== owner || waiting.size >= 16)
              throw Error('Unavailable');
            const check = request.name === 'workspace_status' && request.check === session;
            if (request.name === 'start_shots') {
              if (!plan || plan.id !== request.args?.queueId || plan.projectId !== request.args?.projectId || plan.count > remaining) {
                recordActivity(target);
                socket.end(JSON.stringify({ error: 'Queue expired, already started, or session allowance exhausted' }));
                return;
              }
              remaining -= plan.count;
              plan = undefined;
            }
            if (!check) recordActivity(target);
            waiting.set(id, { socket, name: request.name, check });
            target.webContents.send('studio-mcp-command', { id, session, name: request.name, args: request.args });
          } catch { socket.destroy(); }
        });
      });
      server = local;
      try {
        await new Promise<void>((resolve, reject) => {
          local.once('error', reject);
          local.listen(pipe, resolve);
        });
        if (server !== local || !trusted(event)) throw Error('Disconnected');
        if (process.platform === 'linux') fs.chmodSync(pipe, 0o600);
        descriptor = { pipe, secret };
        fs.writeFileSync(file, JSON.stringify(descriptor), { mode: 0o600 });
        remaining = 6;
        session = randomUUID();
        owner = event.sender;
        owner.once('did-start-navigation', close);
        owner.once('destroyed', close);
      } catch (error) { if (server === local) close(); throw error; }
    }
    return status();
  });
  ipc.handle('studio-mcp-reply', (event, id: string, reply: { queueId?: string; projectId?: string; total?: number; error?: string }) => {
    if (!trusted(event)) return;
    const pending = waiting.get(id);
    if (!pending) return;
    waiting.delete(id);
    if (pending.check) {
      // Discard the project, scene and pick data as well as any raw error.
      pending.socket.end(reply.error ? 'unavailable' : reply.projectId ? 'ready' : 'save');
      return;
    }
    if (pending.name === 'prepare_shots' && reply.projectId && reply.queueId && Number.isInteger(reply.total)
      && reply.total! >= 1 && reply.total! <= 6) plan = { id: reply.queueId, projectId: reply.projectId, count: reply.total! };
    pending.socket.end(JSON.stringify({ ...reply, remainingShots: remaining }) + '\n');
  });
  return close;
}
