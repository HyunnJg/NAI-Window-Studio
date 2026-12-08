// Local MCP stdio entry point, run with the Electron runtime shipped beside this file.
const fs = require('node:fs');
const net = require('node:net');
const readline = require('node:readline');

const string = { type: 'string', minLength: 1 };
const project = { projectId: string };
const queue = { ...project, queueId: string };
function tool(name, description, properties) {
  return { name, description, inputSchema: {
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  } };
}
const tools = [
  tool('workspace_status', 'Read current project, scene IDs, queue progress and human-picked image IDs.', {}),
  tool('prepare_shots', 'Review existing scenes in the open project, one round per repeat. Maximum six shots.', {
    ...project, revision: string, sceneIds: { type: 'array', items: string, minItems: 1, maxItems: 6, uniqueItems: true },
    repeats: { type: 'integer', minimum: 1, maximum: 6 },
  }),
  tool('start_shots', 'Start the reviewed MCP queue using the session shot allowance. May spend NovelAI Anlas.', queue),
  tool('stop_shots', 'Stop this MCP queue. Already sent requests can still incur a charge.', queue),
];

function callStudio(name, args) {
  return new Promise((resolve, reject) => {
    const { pipe, secret } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
    const socket = net.connect(pipe);
    let data = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(JSON.stringify({ secret, name, args }) + '\n'));
    socket.on('error', reject);
    socket.setTimeout(30000, () => socket.destroy(Error('Timeout')));
    socket.on('data', chunk => {
      data += chunk;
      if (data.length > 1024 * 1024) socket.destroy(Error('Response too large'));
    });
    socket.on('close', () => {
      try { resolve(JSON.parse(data)); } catch { reject(Error('Disconnected')); }
    });
  });
}
const write = value => process.stdout.write(JSON.stringify(value) + '\n');
async function dispatch(line) {
  let msg;
  try { msg = JSON.parse(line); } catch {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return;
  }
  const response = { jsonrpc: '2.0', id: msg?.id ?? null };
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    write({ ...response, error: { code: -32600, message: 'Invalid request' } }); return;
  }
  if (msg.id === undefined) return;
  let result;
  switch (msg.method) {
    case 'initialize': {
      const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
      const wanted = msg.params?.protocolVersion;
      result = { protocolVersion: versions.includes(wanted) ? wanted : versions[0], capabilities: { tools: {} },
        serverInfo: { name: 'nai-window-studio', version: '1.0.0' } };
      break;
    }
    case 'ping': result = {}; break;
    case 'tools/list': result = { tools }; break;
    case 'tools/call': {
      const name = msg.params?.name;
      if (!tools.some(t => t.name === name)) {
        write({ ...response, error: { code: -32602, message: 'Unknown tool' } }); return;
      }
      let reply;
      try { reply = await callStudio(name, msg.params.arguments ?? {}); }
      catch { reply = { error: '작업실 연결을 확인하세요. 명령 결과가 불확실하면 상태를 먼저 조회하세요.' }; }
      result = { content: [{ type: 'text', text: JSON.stringify(reply) }], isError: !!reply.error };
      break;
    }
    default: write({ ...response, error: { code: -32601, message: 'Method not found' } }); return;
  }
  write({ ...response, result });
}
readline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', line => { void dispatch(line); });
