const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { profileOf, readProfiles } = require('../vibeProfiles');
const { modelCatalog, parseModels } = require('../main/vibeCatalog');
const { readUsage, usageBook } = require('../main/vibeUsage');
const { reviewBody } = require('../main/vibeReview');

const fast = { name: 'Quick', provider: 'gemini', model: 'gemini-3.8-flash', tier: 'flex',
  extraBody: '{"generationConfig":{"topP":0.9}}', rates: { input: 1, output: 5 } };
const precise = { ...fast, name: 'Careful', tier: 'priority', extraBody: '{"generationConfig":{"topP":0.3}}' };

test('a failed usage replacement keeps the old file and removes only the pending write', t => {
  const fs = require('node:fs');
  const dir = mkdtempSync(join(tmpdir(),'vibe-replace-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'usage.json');
  writeFileSync(file, '[]');
  const book = usageBook(file);
  t.mock.method(fs, 'renameSync', () => { throw Error('locked'); });
  book.record('gemini', fast.model, 'draft', { input: 10 });
  assert.equal(book.summary().saved, false);
  assert.equal(readFileSync(file, 'utf8'), '[]');
  assert.deepEqual(fs.readdirSync(dir), ['usage.json']);
});

test('profiles retain separate options but never serialize a key or a raw request', () => {
  const list = [fast, precise].map(p => ({ ...p, key: 'secret', instruction: 'private',
    rates: { ...p.rates, key: 'secret' } }));
  assert.deepEqual(readProfiles(JSON.stringify(list)), [fast, precise]);
  for (const change of [{ tier:'bogus' }, { model:'sk-proj-test' }, { model:'../file' },
    { extraBody:'{"api_key":"secret"}' }, { rates:{ input: -1, output: 2 } }])
    assert.equal(profileOf({ ...fast, ...change }), undefined);
  assert.deepEqual(readProfiles('{'), []);
});

test('review takes only explicitly scoped sampling options, never draft history or pricing', () => {
  const input = { provider: 'gemini', model: fast.model, criteria: ['face'], sources: [{number: 1}, {number: 2}],
    extraBody: fast.extraBody, sharedInstruction: 'private', reviewOptions: precise };
  const { body } = reviewBody(input, [Buffer.from('example')]);
  assert.equal(JSON.parse(body).generationConfig.topP, 0.3);
  assert.equal(JSON.parse(body).serviceTier, 'priority');
  assert.doesNotMatch(body, /private|0\.9|rates|Careful/);
  assert.throws(() => reviewBody({ ...input, reviewOptions: { extraBody: '{"messages":[]}' } }, []));
});

test('catalog reports only declared capabilities, filtering unsupported methods and unsafe IDs', () => {
  assert.deepEqual(parseModels('openai', { data: [{ id:'vision-tools' }, { id:'sk-bad' }] }), [{ id:'vision-tools' }]);
  assert.deepEqual(parseModels('gemini', { models: [{ name:'models/one' }, { name:'models/two',
    supportedGenerationMethods:['embedContent'] }] }), [{ id:'one' }]);
  assert.deepEqual(parseModels('openrouter', { data: [{ id:'x/test', architecture:{input_modalities:['image']},
    supported_parameters:['top_p'] }] }), [{ id:'x/test', images:true, tools:false }]);
});

test('catalog caches per connection, refreshes, expires and guards against late replies', async () => {
  let key = 'one', calls = 0, clock = 0;
  const catalog = modelCatalog(async () => key, async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/models');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    return Response.json({ data: [{ id:'model-' + ++calls }] });
  }, () => clock);
  const list = async refresh => (await catalog('openai', refresh, () => true)).models[0].id;
  assert.equal(await list(false), 'model-1');
  assert.equal(await list(false), 'model-1');
  assert.equal(await list(true), 'model-2');
  key = 'two';
  assert.equal(await list(false), 'model-3');
  clock += 300001;
  assert.equal(await list(false), 'model-4');
  const delayed = modelCatalog(async () => key, async () => {
    key = 'three';
    return Response.json({data:[{id:'old'}]});
  });
  assert.deepEqual(await delayed('openai', false, () => true), { ok:false });
  assert.deepEqual(await catalog('openai', false, () => false), { ok:false });
  assert.deepEqual(await catalog('vertex', false, () => true), { ok:false });
});

test('offline or untrusted catalog cannot read keys, call a provider or return previously cached models', async () => {
  let allowed = false, reads = 0, calls = 0;
  const load = modelCatalog(async () => {
    if (++reads === 3) allowed = false;
    return 'fake';
  }, async () => {
    calls++;
    return Response.json({ data: [{ id: 'one' }] });
  });
  const list = () => load('openai', false, () => allowed);
  assert.equal((await list()).ok, false);
  assert.equal(reads, 0);
  allowed = true;
  assert.equal((await list()).ok, true);
  assert.equal(reads, 2);
  assert.equal((await list()).ok, false);
  assert.equal((await list()).ok, false);
  assert.equal(reads, 3);
  assert.equal(calls, 1);
  const revoked = modelCatalog(async () => { allowed = false; return 'fake'; },
    async () => { calls++; return Response.json({ data: [] }); });
  allowed = true;
  assert.equal((await revoked('openai', true, () => allowed)).ok, false);
  assert.equal(calls, 1);
});

test('catalog follows same-origin cursors only and refuses an older request after refresh', async () => {
  let release, started;
  const wait = new Promise(resolve => { started = resolve; });
  const load = modelCatalog(async () => 'fake', async url => {
    if (!release) {
      started();
      return new Promise(resolve => { release = resolve; });
    }
    const target = new URL(url);
    assert.equal(target.hostname, 'api.anthropic.com');
    return target.searchParams.has('after_id') ? Response.json({ data:[{id:'last'}] })
      : Response.json({ data:[{id:'first'}], has_more:true, last_id:'https://example.invalid/' });
  });
  const old = load('anthropic', false, () => true);
  await wait;
  assert.deepEqual((await load('anthropic', true, () => true)).models, [{id:'first'}, {id:'last'}]);
  release(Response.json({data:[{id:'stale'}]}));
  assert.deepEqual(await old, {ok:false});
});

test('reported usage takes precedence over estimates including a genuine zero, no price is unknown', () => {
  const data = { model:'vendor/model', usage:{ prompt_tokens: 100, completion_tokens: 25,
    prompt_tokens_details:{ cached_tokens: 80 }, cost: 0.13 } };
  assert.deepEqual(readUsage('openrouter',data,fast.rates), { model:'vendor/model', input:100, output:25,
    cached:80, reported:0.13 });
  data.usage.cost = 0;
  assert.equal(readUsage('openrouter',data,fast.rates).reported, 0);
  delete data.usage.cost;
  assert.equal(readUsage('openrouter',data,fast.rates).estimated, 225 / 1e6);
  assert.equal(readUsage('openrouter',data).estimated, undefined);
  assert.equal(readUsage('openai',{usage:{prompt_tokens:15}},fast.rates).estimated, undefined);
  assert.deepEqual(readUsage('gemini',{}), {});
  assert.equal(readUsage('openai',{model:'sk-secret'}).model, undefined);
});

test('Google counts thinking once and Claude separates cache creation and reads from direct input', () => {
  assert.deepEqual(readUsage('vertexAccount',{modelVersion:'served',usageMetadata:{
    promptTokenCount:50, cachedContentTokenCount:10, candidatesTokenCount:6, thoughtsTokenCount:7
  }}), {model:'served',input:50,cached:10,output:13});
  assert.deepEqual(readUsage('anthropic',{usage:{input_tokens:15, output_tokens:10,
    cache_creation_input_tokens:7, cache_read_input_tokens:8}}), {input:30, cached:8, output:10});
});

test('month/task separation, partial reporting, and no sensitive data in persisted rollups', t => {
  const dir = mkdtempSync(join(tmpdir(),'vibe-months-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'months.json');
  let when = new Date(2026,10,30,23,59);
  const book = usageBook(file, () => when);
  book.record('openai','model','probe',{});
  book.record('openai','model','probe',{input:7,cached:0,estimated:0.01,secret:'secret'});
  book.record('openai','model','revision',{input:2});
  when = new Date(2026,11,1);
  book.record('openai','model','probe',{input:4,output:8});
  assert.doesNotMatch(readFileSync(file,'utf8'), /secret/);
  const { rows } = usageBook(file).summary();
  assert.equal(rows.length, 3);
  const row = rows.find(r => r.month === '2026-11' && r.task === 'probe');
  assert.equal(row.calls, 2);
  assert.deepEqual(row.input,{sum:7,count:1});
  assert.deepEqual(row.cached,{sum:0,count:1});
  assert.deepEqual(row.output,{sum:0,count:0});
  writeFileSync(file,'corrupt');
  const broken = usageBook(file);
  broken.record('openai','model','draft',{});
  assert.equal(broken.summary().saved,false);
  assert.equal(readFileSync(file,'utf8'),'corrupt');
});
