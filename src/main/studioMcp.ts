import { randomBytes, randomUUID } from 'crypto';
import fs from 'fs';
import net from 'node:net';
import path from 'path';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';

const sessionFilename = 'studio-mcp-session.json';

export function clearStudioMcpSession(directory: string) {
  try {
    fs.rmSync(path.join(directory, sessionFilename), { force: true });
  } catch {
    // An inaccessible descriptor must not prevent opening or closing the workspace.
    console.warn('Could not remove the inactive Studio MCP session file.');
  }
}

export function registerStudioMcp(ipc: IpcMain, directory: string, helper: string,
  getWindow: () => BrowserWindow | null, trusted: (e: IpcMainInvokeEvent) => boolean,
  pipeName = () => process.platform === 'darwin'
    ? '/tmp/nai-window-studio-' + randomUUID() + '.sock'
    : '\\\\.\\pipe\\nai-window-studio-' + randomUUID()) {
  const file = path.join(directory, sessionFilename);
  let server: net.Server | undefined;
  let owner: WebContents | undefined;
  let session = '';
  let remaining = 0;
  let plan: { id: string; projectId: string; count: number } | undefined;
  const waiting = new Map<string, { socket: net.Socket; name: string }>();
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
    for (const socket of sockets) socket.destroy();
    waiting.clear();
    clearStudioMcpSession(directory);
  }
  function status() {
    return { enabled: !!session, config: JSON.stringify({ mcpServers: { 'nai-window-studio': {
      command: process.execPath, args: [helper, file], env: { ELECTRON_RUN_AS_NODE: '1' },
    } } }, null, 2) };
  }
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
            if (request.secret !== secret || !session || !target || target.isDestroyed() ||
                target.webContents !== owner || waiting.size >= 16)
              throw Error('Unavailable');
            if (request.name === 'start_shots') {
              if (!plan || plan.id !== request.args?.queueId || plan.projectId !== request.args?.projectId || plan.count > remaining) {
                socket.end(JSON.stringify({ error: 'Queue expired, already started, or session allowance exhausted' }));
                return;
              }
              remaining -= plan.count;
              plan = undefined;
            }
            waiting.set(id, { socket, name: request.name });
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
        if (process.platform === 'darwin') fs.chmodSync(pipe, 0o600);
        fs.writeFileSync(file, JSON.stringify({ pipe, secret }), { mode: 0o600 });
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
    if (pending.name === 'prepare_shots' && reply.projectId && reply.queueId && Number.isInteger(reply.total)
      && reply.total! >= 1 && reply.total! <= 6) plan = { id: reply.queueId, projectId: reply.projectId, count: reply.total! };
    pending.socket.end(JSON.stringify({ ...reply, remainingShots: remaining }) + '\n');
  });
  return close;
}
