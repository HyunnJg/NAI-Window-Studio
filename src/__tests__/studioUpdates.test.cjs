const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const test = require('node:test');
const { createUpdates, isNewer, registerStudioUpdates } = require('../main/studioUpdates');

const day = 86400000;
const release = { tag_name: 'v3.1.23', prerelease: false, draft: false, body: '정식판 변경 내역' };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const calls = [];
  const links = [];
  const options = {
    file: path.join(root, 'updates.json'),
    current: '3.1.22',
    offline: false,
    packaged: true,
    now: () => day,
    request: async (url, init) => {
      calls.push({url, init});
      return Response.json(release);
    },
    openExternal: async url => { links.push(url); },
  };
  return {calls, links, options};
}

test('compares numeric stable versions, including upgrades from a release candidate', () => {
  for (const [installed, latest, expected] of [
    ['3.1.9', '3.1.10', true], ['3.1.22', '3.1.22', false],
    ['3.1.23-rc.2', '3.1.23', true], ['3.1.23+build.4', '3.1.23', false],
    ['3.10.2', '3.9.9', false], ['4.0.0', '3.99.9', false],
    ['3.1.22', '3.1.23-beta.1', false], ['unknown', '3.1.23', false],
  ]) assert.equal(isNewer(installed, latest), expected);
});

test('startup defaults off, explicit check has no credentials, session or project data', async t => {
  const {options, calls} = fixture(t);
  const api = createUpdates(options);
  assert.equal((await api.check('startup')).automatic, false);
  assert.equal(calls.length, 0);
  const [first, second] = await Promise.all([api.check('manual'), api.check('manual')]);
  assert.deepEqual(first, second);
  assert.equal(first.available, true);
  assert.deepEqual(first.latest, {version:'3.1.23', notes:release.body, checkedAt:day});
  assert.equal(calls.length, 1);
  const [{url, init}] = calls;
  assert.equal(url, 'https://api.github.com/repos/HyunnJg/NAI-Window-Studio/releases/latest');
  assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'User-Agent']);
  assert.equal(init.credentials, 'omit');
  assert.equal(init.redirect, 'error');
  assert.equal(init.body, undefined);
  assert.equal(fs.existsSync(options.file), false);
});

test('24 hour interval survives restart; manual refresh, upgrade and opt-out take effect', async t => {
  const {options, calls} = fixture(t);
  let time = day;
  options.now = () => time;
  assert.equal((await createUpdates(options).setAutomatic(true)).automatic, true);
  await createUpdates({...options, packaged:false}).check('startup');
  assert.equal(calls.length, 0);
  await createUpdates(options).check('startup');
  time += day - 1;
  const cached = await createUpdates(options).check('startup');
  assert.equal(cached.latest.notes, release.body);
  assert.equal(cached.available, true);
  assert.equal((await createUpdates({...options,current:'3.1.23'}).status()).available, false);
  assert.equal(calls.length, 1);
  time++;
  const next = createUpdates(options);
  await next.check('startup');
  assert.equal(calls.length, 2);
  await next.check('manual');
  assert.equal(calls.length, 3);
  await next.setAutomatic(false);
  time += day;
  assert.equal((await createUpdates(options).check('startup')).latest, undefined);
  assert.equal(calls.length, 3);
});

test('offline blocks checks and all links even after enabling daily checks online', async t => {
  const {options, calls, links} = fixture(t);
  await createUpdates(options).setAutomatic(true);
  const api = createUpdates({...options, offline:true});
  for (const mode of ['startup','manual']) assert.equal((await api.check(mode)).error, 'offline');
  for (const link of ['latest','history','feedback']) assert.equal(await api.open(link), false);
  assert.equal((await api.setAutomatic(false)).automatic, false);
  assert.deepEqual([calls,links], [[],[]]);
});

test('invalid tags, preview builds and oversized bodies cannot replace the last stable result', async t => {
  const {options} = fixture(t);
  const api = createUpdates(options);
  await api.setAutomatic(true);
  const previous = await api.check('manual');
  for (const change of [{prerelease:true}, {draft:true}, {tag_name:'v3.1.24-rc.1'},
    {tag_name:'javascript:alert(1)'}, {body:'x'.repeat(530000)}]) {
    const result = await createUpdates({...options,request:async()=>Response.json({...release,...change})}).check('manual');
    assert.equal(result.error, 'invalid');
    assert.deepEqual(result.latest, previous.latest);
  }
  const bounded = await createUpdates({...options,request:async()=>Response.json({...release, body:'x'.repeat(15000)})}).check('manual');
  assert.equal(bounded.latest.notes.length, 12000);
});

test('GitHub errors remain distinct and a failed automatic check does not retry on every start', async t => {
  const {options, calls} = fixture(t);
  await createUpdates(options).setAutomatic(true);
  const unavailable = createUpdates({...options, request:async () => {throw Error('network');}});
  assert.equal((await unavailable.check('startup')).error, 'network');
  await createUpdates(options).check('startup');
  assert.equal(calls.length, 0);
  for (const [status, expected] of [[403,'limit'],[429,'limit'],[502,'network'],[200,'invalid']]) {
    const api = createUpdates({...options, request:async () => new Response('error', {status})});
    assert.equal((await api.check('manual')).error, expected);
  }
});

test('bad settings and failed writes never silently enable automatic checks', async t => {
  const {options, calls} = fixture(t);
  for (const text of ['{','{}','{"automatic":"true","attemptedAt":0}']) {
    fs.writeFileSync(options.file, text);
    assert.equal((await createUpdates(options).check('startup')).automatic, false);
  }
  const api = createUpdates({...options, file:path.join(options.file,'invalid')});
  const result = await api.setAutomatic(true);
  assert.equal(result.error, 'storage');
  assert.equal(result.automatic, false);
  assert.equal(calls.length, 0);
});

test('only the trusted frame and fixed GitHub destinations are accepted', async t => {
  const {options, links, calls} = fixture(t);
  let invoke;
  registerStudioUpdates({handle: (_,fn) => { invoke=fn; }}, event => event === 'trusted', options);
  assert.throws(() => invoke('other','check','manual'));
  assert.throws(() => invoke('trusted','other','manual'));
  await assert.rejects(invoke('trusted','check','other'));
  for (const invalid of ['constructor', '__proto__', 'file:///C:/', 'https://invalid.invalid/', ['latest']])
    assert.equal(await invoke('trusted','open',invalid), false);
  for (const valid of ['latest','history','feedback']) assert.equal(await invoke('trusted','open',valid), true);
  assert.deepEqual(links, ['/releases/latest','/releases','/issues/new'].map(s => 'https://github.com/HyunnJg/NAI-Window-Studio'+s));
  assert.equal(calls.length, 0);
});
