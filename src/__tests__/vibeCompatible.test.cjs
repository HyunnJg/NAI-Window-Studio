const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { compatibleConnection } = require('../vibeConnection');
const { compatibleKeys } = require('../main/compatibleKeys');
const { modelCatalog } = require('../main/vibeCatalog');
const { profileOf } = require('../vibeProfiles');
const register = require('../main/geminiCuts').default;

const base = { baseUrl: 'http://127.0.0.1:11434/v1', auth: 'none', format: 'chat' };
const model = 'org/ink:7b-q4_0';
const request = { provider: 'compatible', model, instruction: 'two portraits', characters: ['A'], style: 'test' };
const content = JSON.stringify({ cuts:[{ name: '기쁨', setting:'', emotion:'smile' }], repeats:2 });
const id = '12345678-1234-1234-1234-123456789abc';

test('compatible profiles only keep validated base, authentication mode and wire format', () => {
  const profile = { name:'Ink', ...request, tier:'', extraBody:'', connection: { ...base, key:'secret' } };
  assert.deepEqual(profileOf(profile).connection, base);
  assert.equal(profileOf({...profile, model:''}), undefined);
  assert.equal(profileOf({...profile, model:''}, true).model, '');
  assert.equal(profileOf({...profile, fromCatalog:true}).fromCatalog, true);
  assert.equal(profileOf({...profile, fromCatalog:'not a boolean'}).fromCatalog, undefined);
  assert.equal(JSON.stringify(profileOf(profile)).includes('secret'), false);
  assert.equal(profileOf({ ...profile, connection: undefined }), undefined);
  for (const baseUrl of ['file:///tmp', 'http://host.local/v1', 'http://localhost.example/v1',
    'https://user:pass@example.org/v1', 'https://example.org/v1?key=secret', 'https://example.org/#secret',
    'https://example.org/v1/../admin', 'https://example.org/\\host', 'https://example.org/%2fadmin',
    'http://127.1/v1', 'http://localhost:0/v1']) {
    assert.equal(compatibleConnection({ ...base, baseUrl }), undefined, baseUrl);
  }
  for (const url of ['http://localhost:1234/v1', 'http://[::1]:1234/v1', 'https://example.org/prefix/v1']) {
    assert.equal(compatibleConnection({ ...base, baseUrl:url + '/' }).baseUrl, url);
  }
  assert.equal(compatibleConnection({...base, auth: 'apiKey'}), undefined);
  assert.equal(compatibleConnection({...base, format:'tools'}), undefined);
  assert.equal(profileOf({ ...profile, provider:'openai', model:'o1' }).connection, undefined);
});

async function fixture(t) {
  const records = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    records.push({ url:req.url, method:req.method, auth:req.headers.authorization, raw });
    server.emit('observed');
    res.setHeader('Content-Type', 'application/json');
    if (req.url.startsWith('/slow/')) return;
    if (req.url.startsWith('/moved/')) {
      res.writeHead(307, { Location: '/never' }).end();
      return;
    }
    if (req.method === 'GET') {
      res.end(JSON.stringify({ data:[{ id: model }, {id:'listed-' + records.length}] }));
      return;
    }
    if (req.url.endsWith('/responses')) {
      res.end(JSON.stringify({ model, status:'completed', output:[{ type:'message', role:'assistant',
        content:[{type:'output_text', text:content}] }], usage:{ input_tokens:3, output_tokens:5 } }));
      return;
    }
    res.end(JSON.stringify({ model, choices:[{finish_reason:'stop', message:{content}}],
      usage:{prompt_tokens:4,completion_tokens:2} }));
  });
  server.listen(0,'127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  return { server, records, at: (path, auth = 'none') => ({ ...base, baseUrl:origin + '/' + path, auth }) };
}

function services(t) {
  const dir = mkdtempSync(join(tmpdir(), 'compatible-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const encryption = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async value => Buffer.from(value),
    decryptStringAsync: async bytes => ({result:bytes.toString(),shouldReEncrypt:false}),
  };
  const methods = new Map();
  const ipc = { handle: (name, fn) => methods.set(name, fn) };
  const event = { sender: {} };
  let online = true;
  const allowed = e => online && e === event;
  const keys = compatibleKeys(ipc, dir, encryption, allowed);
  const read = (provider, connection) => {
    assert.equal(provider,'compatible');
    return keys.read(connection);
  };
  const catalog = modelCatalog(read);
  const usage = [];
  register(ipc, read, () => !online, allowed, undefined, (...items) => usage.push(items));
  return { usage, lock:keys.lock, reopen: () => {
      keys.lock();
      return compatibleKeys(ipc, dir, encryption, allowed);
    },
    offline: () => { online = false; },
    key: (c, op = 'status', value, remember = false, frame = event) =>
      methods.get('vibe-compatible-key')(frame, c, op, value, remember),
    list: (c, refresh = false) => catalog('compatible', refresh, () => allowed(event), c),
    draft: (connection, options = {}) => methods.get('gemini-suggest-cuts')(event, {...request,connection,...options},id),
    cancel: () => methods.get('vibe-cancel-cuts')(event, id),
  };
}

test('local check is only GET models, drafts use the chosen format, no image or tool payload', async t => {
  const { records, at } = await fixture(t);
  const { list, draft, usage } = services(t);
  const c = at('v1');
  assert.equal((await list(c)).models[0].id, model);
  assert.equal((await list(c)).ok, true);
  assert.deepEqual(records, [{url:'/v1/models',method:'GET',auth:undefined,raw:''}]);
  assert.deepEqual(usage, []);
  for (const format of ['chat','json','responses']) {
    const result = await draft({...c, format}, {model:'manual:latest', images:['never-send'], tools:['never-send']});
    assert.equal(result.ok, true);
    assert.deepEqual(result.suggestion, JSON.parse(content));
    const last = records.at(-1);
    const body = JSON.parse(last.raw);
    assert.equal(last.auth, undefined);
    assert.equal(body.model, 'manual:latest');
    assert.doesNotMatch(last.raw, /never-send|image_url|tools/);
    assert.equal(last.url, format === 'responses' ? '/v1/responses' : '/v1/chat/completions');
    if (format === 'responses') {
      assert.equal(result.usage.output, 5);
      assert.equal(body.store, false);
      assert.equal(JSON.parse(body.input).instruction, request.instruction);
    } else {
      assert.equal(result.usage.input,4);
      assert.equal(body.response_format?.type, format === 'json' ? 'json_object' : undefined);
      assert.equal(JSON.parse(body.messages[1].content).instruction,request.instruction);
    }
  }
  assert.equal(usage.length, 3);
  assert.equal((await draft(c,{probe:true})).ok,false);
  for (const key of ['headers','baseURL','url','tools','messages','api_key','authorization']) {
    assert.equal((await draft(c,{extraBody:JSON.stringify({[key]:'never-send'})})).ok,false);
  }
  assert.equal(records.length,4);
});

test('keys, model caches and bearer requests are bound to the whole URL, no redirect or offline fallback', async t => {
  const { records, at } = await fixture(t);
  const s = services(t);
  const a = at('a','bearer'), b = at('b','bearer'), moved = at('moved','bearer');
  assert.equal((await s.key(a,'set','key-one',true,{})).ok,false);
  assert.equal((await s.key(a,'set','pst-novel')).ok,false);
  assert.equal((await s.key(a,'set','key-one',true)).ok,true);
  assert.equal((await s.list(a)).ok,true);
  assert.equal((await s.list(b)).ok,false);
  assert.equal((await s.draft(b)).ok,false);
  assert.equal(records.length,1);
  assert.equal((await s.key(b,'set','key-two')).ok,true);
  assert.equal((await s.list(b)).models[1].id,'listed-2');
  assert.equal((await s.draft(a)).ok,true);
  assert.equal((await s.draft(at('a'))).ok,true);
  assert.equal((await s.list(at('a'))).ok,true);
  assert.deepEqual(records.map(x=>x.auth),['Bearer key-one','Bearer key-two','Bearer key-one',undefined,undefined]);
  assert.equal((await s.key(moved,'set','key-three')).ok,true);
  assert.equal((await s.list(moved)).ok,false);
  assert.equal((await s.draft(moved)).ok,false);
  assert.equal(records.length,7);
  assert.ok(records.every(r=>r.url!=='/never'));
  assert.equal((await s.key(a,'clear')).ok,true);
  assert.equal((await s.draft(a)).ok,false);
  s.offline();
  assert.equal((await s.key(b)).ok,false);
  assert.equal((await s.list(b)).ok,false);
  assert.equal((await s.draft(at('a'))).ok,false);
  assert.equal(records.length,7);
});

test('checking partial addresses or clearing a key leaves only active key stores', async t => {
  const { NaiTokenStore } = require('../main/nai/tokenStore');
  const lock = t.mock.method(NaiTokenStore.prototype, 'lock');
  const s = services(t);
  const a = { ...base, auth:'bearer' };
  const b = { ...a, baseUrl:a.baseUrl + '/second' };
  for (let i=1; i<=10; ++i)
    assert.equal((await s.key({...a, baseUrl:a.baseUrl + '/' + i})).status.configured,false);
  await s.key(a, 'set', 'session');
  await s.key(b, 'set', 'clear-me');
  await s.key(b, 'clear');
  assert.equal((await s.key(a)).status.configured, true);
  assert.equal((await s.key(b)).status.configured, false);
  s.lock();
  assert.equal(lock.mock.callCount(), 1);
});

test('after restart only remembered credentials are available at their original address', async t => {
  const s = services(t);
  const a = { ...base, auth:'bearer' };
  const b = { ...a, baseUrl:'http://127.0.0.1:1234/v1' };
  assert.equal((await s.key(a, 'set', 'persistent', true)).ok, true);
  assert.equal((await s.key(b, 'set', 'session')).ok, true);
  const reopened = s.reopen();
  assert.equal(await reopened.read(a), 'persistent');
  assert.equal(await reopened.read(base), '');
  await assert.rejects(reopened.read(b), { code:'TOKEN_MISSING' });
  await assert.rejects(reopened.read({ ...a, baseUrl:a.baseUrl + '/different' }), { code:'TOKEN_MISSING' });
});

test('local request can be cancelled or time out without trying another server', async t => {
  const { records, server, at } = await fixture(t);
  const s = services(t);
  const observed = once(server, 'observed');
  const pending = s.draft(at('slow'));
  await observed;
  assert.equal(s.cancel(), true);
  assert.equal((await pending).ok,false);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal,'timeout', () => timeout(200));
  assert.equal((await s.draft(at('slow'))).ok,false);
  assert.equal(records.length,2);
  assert.equal(s.usage.length,2);
});
