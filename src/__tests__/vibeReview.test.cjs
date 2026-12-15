const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const sharp = require('sharp');
const { default: register, parseFindings, reviewBody } = require('../main/vibeReview');
const { imageModels } = require('../vibeReview');
const { imageFormat } = require('../workspaceReference');
const hash = b => createHash('sha256').update(b).digest('hex');

async function fixture(count = 1) {
  const channels = new Map();
  const sender = {};
  const owner = { sender };
  const input = { provider: 'gemini', model: 'gemini-4-hydrogen',
    projectId: randomUUID(), revision: hash('rev'), instruction: 'check cuff colors', criteria: ['outfit'], sources: [] };
  const files = {};
  const images = new Map();
  for (let i = 0; i <= count; i++) {
    const bytes = await sharp({ create: { height: 30, width: 24, channels: 4,
      background: { r: 220 - i * 7, g: 40, b: 25 + i * 7, alpha: 0.98 } } })
      .withExif({ IFD0: { ImageDescription: 'PRIVATE-PROMPT' } }).png().toBuffer();
    const source = { number: 72 - i * 2, sha256: hash(bytes), kind: i === count ? 'file' : i ? 'result' : 'reference' };
    if (source.kind === 'file') files[source.number] = bytes;
    else {
      source.id = randomUUID();
      if (!i) source.sceneId = 'scene-1';
      images.set(source.id, bytes);
    }
    input.sources.push(source);
  }
  const env = { online: true, trusted: true, calls: [], keys: 0, revision: input.revision };
  const store = {
    async image(id, imageId, revision) {
      assert.equal(id, input.projectId);
      assert.equal(revision, env.revision);
      if (!images.has(imageId)) throw Error('private-path');
      return images.get(imageId);
    },
    referenceImage(id, sceneId, purpose, ref, revision) {
      assert.equal(sceneId, 'scene-1');
      assert.equal(purpose, 'reference');
      return store.image(id, ref, revision);
    },
  };
  register({ handle(name, fn) { channels.set(name, fn); } }, store, async () => {
    env.keys++;
    if (env.beforeSend) env.beforeSend();
    return 'test-key';
  }, () => !env.online, e => env.trusted && e.sender === sender, async (_, options) => {
    env.calls.push(options);
    if (env.response) return env.response(options);
    const numbers = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text).targets;
    const text = JSON.stringify({ findings: numbers.reverse().map(number => ({ number,
      verdict: 'uncertain', reason: 'too small ' + number })) });
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  });
  const id = randomUUID();
  return { env, input, files, images,
    prepare: () => channels.get('vibe-review-prepare')(owner, id, input, files),
    cancel: () => channels.get('vibe-review-cancel')(owner, id),
    send: (ticket, event = owner) => channels.get('vibe-review-send')(event, ticket, files) };
}

test('compatible draft profiles cannot opt into sending a contact sheet as a custom model', async () => {
  const f = await fixture();
  Object.assign(f.input, { provider:'compatible', model:'test', customModel:true });
  assert.equal((await f.prepare()).ok, false);
  assert.equal(f.env.keys, 0);
  assert.equal(f.env.calls.length, 0);
});

for (const count of [6, 24]) test('review ' + count + ' targets: exact numbered previews, repeated reference, stable ID mapping, one submit', async () => {
  const f = await fixture(count);
  const original = structuredClone(f.input);
  const result = await f.prepare();
  assert.equal(result.ok, true, result.message);
  assert.equal(f.env.keys, 0);
  assert.equal(f.env.calls.length, 0);
  const { ticket, pages, bytes } = result.value;
  assert.equal(pages.length, count / 6);
  // Simulate reordered project results. The source ID, never the current index, resolves each cut.
  const entries = [...f.images.entries()].reverse();
  f.images.clear();
  entries.forEach(([k, v]) => f.images.set(k, v));
  assert.equal((await f.send(ticket, { sender: {} })).ok, false);
  const [answer, duplicate] = await Promise.all([f.send(ticket), f.send(ticket)]);
  assert.equal(answer.ok, true, answer.message);
  assert.equal(duplicate.ok, false);
  assert.equal((await f.send(ticket)).ok, false);
  assert.equal(f.env.calls.length, 1);
  const request = f.env.calls[0];
  assert.equal(Buffer.byteLength(request.body), bytes);
  assert.equal(request.redirect, 'error');
  for (const s of f.input.sources)
    for (const value of [s.id, s.sha256, f.input.projectId, 'PRIVATE-PROMPT'].filter(Boolean))
      assert.ok(!request.body.includes(value));
  const parts = JSON.parse(request.body).contents[0].parts;
  assert.deepEqual(JSON.parse(parts[0].text), { baseline: 72, targets: original.sources.slice(1).map(s => s.number),
    instruction: 'check cuff colors', criteria: ['outfit'], language: 'ko' });
  assert.equal(parts.length, 1 + pages.length);
  for (const [i, page] of pages.entries()) {
    assert.equal(parts[i + 1].inlineData.data, page.toString('base64'));
    assert.equal(imageFormat(page), 'jpeg');
    const info = await sharp(page).metadata();
    assert.equal(info.hasAlpha, false);
    assert.equal(info.exif, undefined);
    const pixel = async x => (await sharp(page).extract({ left: x, top: 200, width: 1, height: 1 }).raw().toBuffer())[0];
    assert.ok(Math.abs((await pixel(256)) - 220) < 6);
    assert.ok(Math.abs((await pixel(684)) - (220 - (i * 6 + 1) * 7)) < 6);
  }
  assert.deepEqual(answer.value.map(r => r.reason), original.sources.slice(1).map(s => 'too small ' + s.number));
  assert.deepEqual(f.input, original);
});

test('review preview cancel before or after rendering never reads a key or contacts a provider', async () => {
  const f = await fixture();
  const inFlight = f.prepare();
  assert.ok(f.cancel());
  assert.equal((await inFlight).ok, false);
  const preview = await f.prepare();
  assert.ok(f.cancel());
  assert.equal((await f.send(preview.value.ticket)).ok, false);
  assert.equal(f.env.keys, 0);
  assert.equal(f.env.calls.length, 0);
});

test('review rejects invalid models, duplicate selections, unsupported files and more than 24 targets', async () => {
  const f = await fixture(2);
  const valid = f.input.model;
  f.input.model = 'text-only';
  assert.equal((await f.prepare()).ok, false);
  f.input.model = valid;
  f.input.sources.push(f.input.sources[0]);
  assert.equal((await f.prepare()).ok, false);
  f.input.sources.pop();
  const file = f.input.sources.at(-1);
  f.files[file.number] = Buffer.from('<svg/>');
  file.sha256 = hash(f.files[file.number]);
  assert.equal((await f.prepare()).ok, false);
  const tooMany = await fixture(25);
  assert.equal((await tooMany.prepare()).ok, false);
  assert.throws(() => reviewBody(f.input, [Buffer.alloc(3 * 1024 * 1024)]));
  assert.equal(f.env.calls.length, 0);
});

test('review rejects deleted or changed sources, lost access and offline before transport', async () => {
  for (const change of [
    f => f.images.delete(f.input.sources[1].id),
    f => f.images.set(f.input.sources[0].id, Buffer.from('wrong')),
    f => { f.files[f.input.sources[2].number] = Buffer.from('changed'); },
    f => { f.env.revision = hash('different project snapshot'); },
    f => { f.env.online = false; },
    f => { f.env.beforeSend = () => { f.env.trusted = false; }; },
    f => { f.env.beforeSend = () => f.images.clear(); },
  ]) {
    const f = await fixture(2);
    const preview = await f.prepare();
    change(f);
    const result = await f.send(preview.value.ticket);
    assert.equal(result.ok, false);
    assert.doesNotMatch(result.message, /private-path/);
    assert.equal(f.env.calls.length, 0);
  }
});

test('offline or untrusted review never reads the key, authorizes Vertex, or sends sheets', async () => {
  for (const field of ['online', 'trusted']) {
    const f = await fixture();
    f.input.provider = 'vertexAccount';
    f.env[field] = false;
    assert.equal((await f.prepare()).ok, false);
    f.env[field] = true;
    const preview = await f.prepare();
    f.env[field] = false;
    assert.equal((await f.send(preview.value.ticket)).ok, false);
    assert.equal(f.env.keys, 0);
    assert.equal(f.env.calls.length, 0);
    f.cancel();
  }
  const f = await fixture();
  const preview = await f.prepare();
  f.env.beforeSend = () => { f.env.online = false; };
  assert.equal((await f.send(preview.value.ticket)).ok, false);
  assert.equal(f.env.keys, 1);
  assert.equal(f.env.calls.length, 0);
});

test('review transport preserves HTTP status and distinguishes output limits from invalid findings', async () => {
  for (const status of [400, 404, 429, 500, 200]) {
    const f = await fixture();
    const preview = await f.prepare();
    f.env.response = () => status === 200 ? Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] })
      : new Response('private failure body', { status });
    const reply = await f.send(preview.value.ticket);
    assert.equal(reply.ok, false);
    assert.equal(reply.attempted, true);
    assert.doesNotMatch(reply.message, /private failure body/);
    if (status === 200) assert.match(reply.message, /출력 한도.*컷 수/);
    else {
      assert.ok(reply.message.includes('HTTP ' + status), reply.message);
      assert.match(reply.message, [400, 404].includes(status) ? /검수 모델/ : /키 권한/);
    }
  }
});

test('review aborts a submitted request and never retries a consumed ticket', async () => {
  const f = await fixture();
  const preview = await f.prepare();
  f.env.response = options => {
    f.cancel();
    options.signal.throwIfAborted();
  };
  const result = await f.send(preview.value.ticket);
  assert.equal(result.ok, false);
  assert.equal(result.attempted, true);
  assert.equal(result.end,'stopped');
  assert.equal((await f.send(preview.value.ticket)).ok, false);
  assert.equal(f.env.calls.length, 1);
});

test('a lost review response is unknown and needs another preview and consent',async()=>{
  const f=await fixture();
  const preview=await f.prepare();
  f.env.response=()=>{throw Error('disconnected');};
  const result=await f.send(preview.value.ticket);
  assert.equal(result.end,'unknown');
  assert.equal((await f.send(preview.value.ticket)).ok,false);
  assert.equal(f.env.calls.length,1);
});

test('review findings must cover each requested ID once, with grounds and a known verdict', () => {
  const finding = { number: 3, reason: 'sleeve', verdict: 'different' };
  for (const bad of [{ number: 7 }, { number: 3 }, { number: '6' }, { reason: ' ' }, { verdict: 'good' }])
    assert.throws(() => parseFindings(JSON.stringify({ findings: [finding, { ...finding, number: 6, ...bad }] }), [3, 6]));
  assert.throws(() => parseFindings(JSON.stringify({ findings: [finding] }), [3, 6]));
});

test('each provider sends only its image envelope, review text and numbered JPEGs', () => {
  for (const [provider, models] of Object.entries(imageModels)) {
    const input = { provider, model: models[0], criteria: ['face'], instruction: 'inspect',
      sources: [{ number: 1 }, { number: 12 }], sharedInstruction: 'DO-NOT-SEND', extraBody: 'DO-NOT-SEND' };
    const data = Buffer.from('sample').toString('base64');
    const { body } = reviewBody(input, [Buffer.from('sample')]);
    assert.ok(!body.includes('DO-NOT-SEND'));
    const b = JSON.parse(body);
    if (provider === 'anthropic') assert.equal(b.messages[0].content[0].source.data, data);
    else if (b.messages) assert.equal(b.messages[1].content[1].image_url.url, 'data:image/jpeg;base64,' + data);
    else assert.equal(b.contents[0].parts[1].inlineData.data, data);
  }
});
