const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { promises: fs } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');
const register = require('../main/projects/resultExport').default;
const { png } = require('./fixtures/nai/png.cjs');
const { ProjectError } = require('../workspaceProject');
const { gameAssetFilename } = require('../gameAssetExport');

async function fixture(t) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), 'sdstudio-export-'),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const profile = path.join(directory, 'profile');
  await fs.mkdir(profile);
  const id = randomUUID();
  const data = [Buffer.from(png(1, 1)), Buffer.from(png(2, 1))];
  const images = data.map((bytes) => ({
    id: randomUUID(),
    sceneId: randomUUID(),
    model: 'nai-diffusion-4-5-full',
    seed: 7,
    pngBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }));
  const project = { images, trashedImageIds: [] };
  let invoke;
  const state = {
    trusted: true,
    reads: [],
    choose: async (_, ext) => path.join(directory, 'export.' + ext),
  };
  register(
    {
      handle: (_, fn) => {
        invoke = fn;
      },
    },
    {
      readManifest: async () => ({ project }),
      readPNG: async (_, hash) => {
        state.reads.push(hash);
        if (hash === state.corrupt) throw new ProjectError('PROJECT_CORRUPT');
        return data[images.findIndex((i) => i.sha256 === hash)];
      },
    },
    profile,
    () => state.trusted,
    (...args) => state.choose(...args),
  );
  return {
    state,
    images,
    data,
    directory,
    profile,
    project,
    save: (ids = images.map((i) => i.id), options) => invoke({}, id, ids, options),
  };
}

test('explicit ZIP keeps one original and uses the project-wide numbering, including hidden cuts', async (t) => {
  const f = await fixture(t);
  const [first, second] = f.images;
  second.sceneId = first.sceneId;
  f.project.scenes = [{ id: first.sceneId, name: '정원' }];
  f.project.trashedImageIds = [first.id];
  const options = { format: 'zip', rule: 'scene' };
  for (const invalid of [[], [first.id], [second.id, second.id]]) {
    assert.equal((await f.save(invalid, options)).ok, false);
  }
  for (const invalid of [{...options, rule: 'other'}, {...options, extra: 1}, { format: 'zip' }]) {
    assert.equal((await f.save([second.id], invalid)).ok, false);
  }
  assert.deepEqual(f.state.reads, []);
  for (const rule of ['scene', 'default']) {
    assert.deepEqual(await f.save([second.id], { ...options, rule }), { ok: true, value: true });
    const zip = await JSZip.loadAsync(await fs.readFile(path.join(f.directory, 'export.zip')), { checkCRC32: true });
    const entries = Object.values(zip.files);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].name, rule === 'scene' ? '정원_02.png' : '001-7-' + second.id + '.png');
    assert.deepEqual(await entries[0].async('nodebuffer'), f.data[1]);
  }
  f.state.choose = async () => undefined;
  assert.deepEqual(await f.save([second.id], options), { ok: true, value: false });
  assert.equal(f.state.reads.length, 2);
  f.state.choose = async () => {
    f.project.trashedImageIds.push(second.id);
    return path.join(f.directory, 'later.zip');
  };
  assert.deepEqual(await f.save([second.id], options), { ok: false, code: 'PROJECT_NOT_FOUND' });
  assert.equal(f.state.reads.length, 2);
});

test('a supplemental cut gets an unused number and preserves all 23 original ZIP entries', async (t) => {
  const { createGameAssetSession, restoreGameAssetRows } = require('../renderer/generation/gameAssetSession');
  const f = await fixture(t);
  const image = { ...f.images[0], draft: { characters: [{ enabled: true, prompt: 'actor' }] } };
  const scenes = [{ id: image.sceneId, name: 'recipe · Mina · 기쁨' }];
  f.images.splice(0, f.images.length, ...Array.from({ length: 23 }, () => ({ ...image, id: randomUUID() })));
  const session = createGameAssetSession();
  const rows = restoreGameAssetRows(session, f.images, scenes);
  rows[0].variant = 24;
  for (const draft of rows) session.cuts.set(draft.imageId, { draft });
  const saveZip = async (entries) => {
    const reply = await f.save(undefined, { format: 'game-assets', rows: entries, expectedEmotions: ['기쁨'] });
    assert.deepEqual(reply, { ok: true, value: true });
    return JSZip.loadAsync(await fs.readFile(path.join(f.directory, 'export.zip')), { checkCRC32: true });
  };
  const before = await saveZip(rows);
  f.images.push({ ...image, id: randomUUID() });
  const after = await saveZip(restoreGameAssetRows(session, f.images, scenes));
  const names = zip => Object.keys(zip.files).filter(name => name.endsWith('.png'));
  assert.equal(names(before).length, 23);
  assert.equal(names(after).length, 24);
  assert.deepEqual(names(after).filter(name => !before.file(name)), ['Mina_기쁨_01.png']);
  for (const name of names(before)) {
    assert.deepEqual(await after.file(name).async('nodebuffer'), await before.file(name).async('nodebuffer'));
  }
});

test('PNG and same-seed ZIP exports preserve original bytes in project order', async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await f.save([f.images[1].id]), { ok: true, value: true });
  assert.deepEqual(
    await fs.readFile(path.join(f.directory, 'export.png')),
    f.data[1],
  );
  assert.deepEqual(await f.save(f.images.map((i) => i.id).reverse()), {
    ok: true,
    value: true,
  });
  const zip = await JSZip.loadAsync(
    await fs.readFile(path.join(f.directory, 'export.zip')),
    { checkCRC32: true },
  );
  const entries = Object.values(zip.files);
  assert.equal(entries.length, 2);
  for (const [index, entry] of entries.entries()) {
    assert.ok(entry.name.endsWith(f.images[index].id + '.png'));
    assert.deepEqual(await entry.async('nodebuffer'), f.data[index]);
  }
});

test('scene filenames survive trash and restore in single PNG and ZIP exports', async (t) => {
  const f = await fixture(t);
  const [first, second] = f.images;
  second.sceneId = first.sceneId;
  f.project.scenes = [{ id: first.sceneId, name: '정원' }];
  const third = { ...first, id: randomUUID() };
  f.images.push(third);
  const named = { format: 'named', rule: 'scene' };
  const saved = { ok: true, value: true };
  const suggested = [];
  f.state.choose = async (name, ext) => {
    suggested.push(name);
    return path.join(f.directory, 'export.' + ext);
  };

  assert.deepEqual(await f.save([second.id], named), saved);
  f.project.trashedImageIds = [first.id];
  assert.deepEqual(await f.save([second.id], named), saved);
  assert.deepEqual(await f.save([first.id], named), { ok: false, code: 'PROJECT_NOT_FOUND' });
  assert.deepEqual(await f.save([third.id, second.id], named), saved);
  const zip = await JSZip.loadAsync(await fs.readFile(path.join(f.directory, 'export.zip')));
  assert.deepEqual(Object.keys(zip.files), ['정원_02.png', '정원_03.png']);
  assert.deepEqual(await zip.file('정원_02.png').async('nodebuffer'), f.data[1]);
  assert.deepEqual(await zip.file('정원_03.png').async('nodebuffer'), f.data[0]);
  f.project.trashedImageIds = [];
  assert.deepEqual(await f.save([second.id], named), saved);
  assert.deepEqual(suggested.filter(name => name.endsWith('.png')), Array(3).fill('정원_02.png'));
});

test('same-name scenes keep distinct filenames when the earlier cut is hidden and restored', async (t) => {
  const f = await fixture(t);
  const [first, second] = f.images;
  f.project.scenes = f.images.map(image => ({ id: image.sceneId, name: '정원' }));
  const named = { format: 'named', rule: 'scene' };
  const expected = ['정원_01.png', '정원_' + second.id + '.png'];
  const suggested = [];
  f.state.choose = async (name) => {
    suggested.push(name);
    return undefined;
  };
  const preview = async (id) => {
    assert.deepEqual(await f.save([id], named), { ok: true, value: false });
  };

  await preview(first.id);
  await preview(second.id);
  f.project.trashedImageIds = [first.id];
  await preview(second.id);
  f.project.trashedImageIds = [];
  await preview(first.id);
  await preview(second.id);
  assert.deepEqual(suggested, [...expected, expected[1], ...expected]);
});

function gameOptions(images) {
  return {
    format: 'game-assets',
    rows: images.map((image, index) => ({
      imageId: image.id,
      characterId: index ? 'rhea' : 'marin',
      expressionId: index ? 'happy' : 'sad',
      variant: 1,
    })),
  };
}

test('game export always saves a ZIP with mapped originals and a minimal JSON, CSV and coverage report', async (t) => {
  const f = await fixture(t);
  const [generated, legacy] = f.images;
  generated.seed = 0;
  generated.draft = { prompt: 'private prompt fixture' };
  legacy.origin = 'v3-pick';
  legacy.filename = 'private-file.png';
  legacy.sourceScene = 'private scene fixture';
  delete legacy.seed;
  delete legacy.model;

  const saved = path.join(f.directory, 'game.zip');
  f.state.choose = async (name, extension) => {
    assert.equal(extension, 'zip');
    assert.match(name, /^sdstudio-game-assets-.+\.zip$/);
    return saved;
  };
  const options = gameOptions(f.images);
  const ids = f.images.map((i) => i.id);
  assert.deepEqual(
    await f.save([ids[0]], { ...options, rows: [options.rows[0]] }),
    { ok: true, value: true },
  );
  const single = await JSZip.loadAsync(await fs.readFile(saved));
  assert.equal(Object.keys(single.files).length, 4);
  const { assets: first } = JSON.parse(
    await single.file('assets.json').async('string'),
  );
  assert.equal(first[0].seed, 0);
  assert.deepEqual(
    await single.file(first[0].file).async('nodebuffer'),
    f.data[0],
  );

  assert.deepEqual(
    await f.save([...ids].reverse(), {
      ...options,
      rows: [...options.rows].reverse(),
    }),
    { ok: true, value: true },
  );
  const zip = await JSZip.loadAsync(await fs.readFile(saved), {
    checkCRC32: true,
  });
  const data = JSON.parse(await zip.file('assets.json').async('string'));
  assert.equal(data.format, 'sdstudio-game-assets');
  assert.equal(data.version, 1);
  assert.deepEqual(
    data.assets.map((a) => a.imageId),
    ids,
  );
  assert.equal(Object.keys(zip.files).length, 5);
  for (const [i, row] of options.rows.entries()) {
    const image = f.images[i];
    const file = gameAssetFilename(row);
    assert.deepEqual(data.assets[i], {
      file,
      characterId: row.characterId,
      expressionId: row.expressionId,
      variant: row.variant,
      imageId: image.id,
      sceneId: image.sceneId,
      origin: i ? 'v3-pick' : 'generated',
      seed: i ? null : 0,
      model: i ? null : generated.model,
      sha256: image.sha256,
      pngBytes: image.pngBytes,
    });
    assert.deepEqual(await zip.file(file).async('nodebuffer'), f.data[i]);
  }
  const csv = await zip.file('assets.csv').async('nodebuffer');
  assert.deepEqual(csv.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
  const [header, row1, row2] = csv.subarray(3).toString('utf8').split('\r\n');
  assert.equal(header, Object.keys(data.assets[0]).join(','));
  assert.ok(row1.includes('"generated","0","nai-diffusion-4-5-full"'));
  assert.ok(row2.includes('"v3-pick","",""'));
  const report = await zip.file('ASSETS.md').async('text');
  assert.match(report, /marin \| sad \(1\) \| happy/);
  assert.match(report, /rhea \| happy \(1\) \| sad/);
  assert.doesNotMatch(
    JSON.stringify(data) + csv.toString() + report,
    /private/,
  );
});

test('composed and decomposed Korean IDs share one spelling in ZIP entries, both manifests and the report', async (t) => {
  const f = await fixture(t);
  const opts = gameOptions(f.images);
  opts.rows.forEach((row, index) => {
    row.characterId = index ? '단비' : '단비'.normalize('NFD');
    row.expressionId = index ? '기쁨'.normalize('NFD') : '기쁨';
    row.variant = index + 1;
  });
  assert.deepEqual(await f.save(undefined, opts), { ok: true, value: true });
  const zip = await JSZip.loadAsync(await fs.readFile(path.join(f.directory, 'export.zip')));
  const manifest = JSON.parse(await zip.file('assets.json').async('string'));
  const csv = await zip.file('assets.csv').async('string');
  for (const [index, asset] of manifest.assets.entries()) {
    const filename = `단비_기쁨_0${index + 1}.png`;
    assert.equal(asset.file, filename);
    assert.equal(asset.characterId, '단비');
    assert.equal(asset.expressionId, '기쁨');
    assert.ok(csv.includes(`"${filename}","단비","기쁨"`));
    assert.deepEqual(await zip.file(filename).async('nodebuffer'), f.data[index]);
  }
  const report = await zip.file('ASSETS.md').async('string');
  assert.match(report, /캐릭터 1명 · 표정 1개/);
  assert.match(report, /단비 \| 기쁨 \(2\) \| 없음/);
});

test('game options reject malformed rows, paths and selections before choosing a destination', async (t) => {
  const f = await fixture(t);
  const ids = f.images.map((i) => i.id);
  const options = gameOptions(f.images);
  let prompts = 0;
  f.state.choose = async () => {
    prompts++;
  };
  const [row1, row2] = options.rows;
  for (const invalid of [
    ...[null, '기쁨', ['unknown'], ['슬픔', '슬픔'], [1]].map((expectedEmotions) => ({ ...options, expectedEmotions })),
    null,
    false,
    {},
    [],
    { ...options, format: 'custom' },
    { ...options, extra: 1 },
    { ...options, rows: null },
    { ...options, rows: [null, row2] },
    { ...options, rows: [row1] },
    { ...options, rows: [row1, row1] },
    { ...options, rows: [row1, { ...row2, imageId: randomUUID() }] },
    { ...options, rows: [row1, { ...row2, characterId: '../escape' }] },
    { ...options, rows: [row1, { ...row2, seed: 123 }] },
    { ...options, rows: [row1, { ...row1, imageId: row2.imageId }] },
  ]) {
    assert.deepEqual(await f.save(ids, invalid), {
      ok: false,
      code: 'PROJECT_INPUT',
    });
  }
  assert.equal(prompts, 0);
  assert.deepEqual(await f.save(ids, options), { ok: true, value: false });
  assert.deepEqual(f.state.reads, []);

  f.state.choose = async () => {
    f.project.trashedImageIds = [ids[0]];
    return path.join(f.directory, 'invalid.zip');
  };
  assert.deepEqual(await f.save(ids, options), {
    ok: false,
    code: 'PROJECT_NOT_FOUND',
  });
  assert.deepEqual(f.state.reads, []);
  assert.deepEqual(await fs.readdir(f.directory), ['profile']);
});

test('optional targets export the same missing pairs in JSON and the report and preserve original asset records', async (t) => {
  const f = await fixture(t);
  const opts = gameOptions(f.images);
  opts.rows[0].expressionId = '기쁨'.normalize('NFD');
  opts.rows[1].expressionId = 'Happy';
  const read = async () => JSZip.loadAsync(await fs.readFile(path.join(f.directory, 'export.zip')));
  assert.equal((await f.save(undefined, opts)).ok, true);
  const original = await read();
  const originalManifest = JSON.parse(await original.file('assets.json').async('string'));
  assert.equal(Object.hasOwn(originalManifest, 'targetCoverage'), false);
  assert.doesNotMatch(await original.file('ASSETS.md').async('string'), /목표 표정 점검/);
  assert.equal((await f.save(undefined, { ...opts, expectedEmotions: ['기쁨', '분노'] })).ok, true);
  const checked = await read();
  const { targetCoverage, ...baseManifest } = JSON.parse(await checked.file('assets.json').async('string'));
  assert.deepEqual(baseManifest, originalManifest);
  assert.deepEqual(targetCoverage, {
    scope: 'exported-characters',
    expectedExpressionIds: ['happy', 'angry'],
    missing: [
      { characterId: 'marin', expressionId: 'angry' },
      { characterId: 'rhea', expressionId: 'angry' },
    ],
  });
  const report = await checked.file('ASSETS.md').async('string');
  assert.ok(report.includes('| marin | 분노 |'));
  assert.ok(report.includes('이번 ZIP에 한 장 이상 담긴 인물만 점검'));
  assert.ok(report.includes('| rhea | 분노 |'));
  for (const name of Object.keys(original.files).filter((name) => name !== 'ASSETS.md' && name !== 'assets.json'))
    assert.deepEqual(await checked.file(name).async('nodebuffer'), await original.file(name).async('nodebuffer'));

  assert.equal((await f.save(undefined, { ...opts, expectedEmotions: ['기쁨'] })).ok, true);
  const complete = await read();
  const manifest = JSON.parse(await complete.file('assets.json').async('string'));
  assert.deepEqual(manifest.targetCoverage, {
    scope: 'exported-characters', expectedExpressionIds: ['happy'], missing: [],
  });
});

test('game export revalidates options, protects spreadsheet cells and leaves a prior ZIP intact on read failure', async (t) => {
  const f = await fixture(t);
  const ids = f.images.map((i) => i.id);
  const opts = gameOptions(f.images);
  const dest = path.join(f.directory, 'previous.zip');
  f.state.choose = async () => {
    opts.rows.pop();
    return dest;
  };
  assert.deepEqual(await f.save(ids, opts), {
    ok: false,
    code: 'PROJECT_INPUT',
  });
  assert.deepEqual(f.state.reads, []);
  f.state.choose = async () => dest;
  f.images[0].model = '=test("quoted", 1)';
  assert.deepEqual(await f.save(ids, gameOptions(f.images)), {
    ok: true,
    value: true,
  });
  const prior = await fs.readFile(dest);
  const zip = await JSZip.loadAsync(prior);
  const csv = await zip.file('assets.csv').async('string');
  assert.ok(csv.includes(`"'=test(""quoted"", 1)"`));
  const manifest = JSON.parse(await zip.file('assets.json').async('string'));
  assert.equal(manifest.assets[0].model, f.images[0].model);
  f.state.corrupt = f.images[1].sha256;
  assert.deepEqual(await f.save(ids, gameOptions(f.images)), {
    ok: false,
    code: 'PROJECT_CORRUPT',
  });
  assert.deepEqual(await fs.readFile(dest), prior);
  assert.deepEqual((await fs.readdir(f.directory)).sort(), [
    'previous.zip',
    'profile',
  ]);
});

test('mixed V3 picks and generated results export without a fabricated seed', async (t) => {
  const f = await fixture(t);
  const image = f.images[0];
  delete image.seed;
  image.origin = 'v3-pick';
  f.state.choose = async (name, ext) => {
    if (ext === 'png') assert.equal(name, `sdstudio-v3-${image.id.slice(0, 8)}.png`);
    return path.join(f.directory, 'mixed.' + ext);
  };
  assert.equal((await f.save([image.id])).ok, true);
  assert.equal((await f.save()).ok, true);
  const zip = await JSZip.loadAsync(await fs.readFile(path.join(f.directory, 'mixed.zip')));
  assert.deepEqual(await zip.file(`001-v3-${image.id}.png`).async('nodebuffer'), f.data[0]);
  assert.deepEqual(await zip.file(`002-7-${f.images[1].id}.png`).async('nodebuffer'), f.data[1]);
});

test('a bad second result leaves a previous ZIP intact and removes the partial export', async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.directory, 'export.zip'), 'previous');
  f.state.corrupt = f.images[1].sha256;
  assert.deepEqual(await f.save(), { ok: false, code: 'PROJECT_CORRUPT' });
  assert.equal(
    await fs.readFile(path.join(f.directory, 'export.zip'), 'utf8'),
    'previous',
  );
  assert.deepEqual((await fs.readdir(f.directory)).sort(), [
    'export.zip',
    'profile',
  ]);
});

test('invalid or hidden selection, cancellation and trust loss never write results', async (t) => {
  const f = await fixture(t);
  const ids = f.images.map((i) => i.id);
  assert.equal((await f.save([])).code, 'PROJECT_INPUT');
  assert.equal((await f.save([ids[0], ids[0]])).code, 'PROJECT_INPUT');
  f.project.trashedImageIds = [ids[0]];
  assert.equal((await f.save()).code, 'PROJECT_NOT_FOUND');
  f.project.trashedImageIds = [];
  f.state.choose = async () => undefined;
  assert.deepEqual(await f.save(), { ok: true, value: false });
  f.state.choose = async () => path.join(f.profile, 'export.zip');
  assert.equal((await f.save()).code, 'PROJECT_INPUT');
  f.state.choose = async () => {
    f.state.trusted = false;
    return path.join(f.directory, 'invalid.zip');
  };
  assert.equal((await f.save()).code, 'PROJECT_UNTRUSTED');
  assert.equal(f.state.reads.length, 0);
  assert.deepEqual(await fs.readdir(f.directory), ['profile']);
});

test('a result hidden while choosing a destination stops the export before any PNG read', async (t) => {
  const f = await fixture(t);
  f.state.choose = async () => {
    f.project.trashedImageIds = [f.images[1].id];
    return path.join(f.directory, 'picked.zip');
  };
  assert.deepEqual(await f.save(), { ok: false, code: 'PROJECT_NOT_FOUND' });
  assert.deepEqual(f.state.reads, []);
  assert.deepEqual(await fs.readdir(f.directory), ['profile']);
});

test('a full gallery keeps distinct records even when all 640 use the same PNG and seed', async (t) => {
  const f = await fixture(t);
  const original = f.images[0];
  f.images.splice(
    0,
    f.images.length,
    ...Array.from({ length: 640 }, () => ({ ...original, id: randomUUID() })),
  );
  assert.deepEqual(await f.save(), { ok: true, value: true });
  const zip = await JSZip.loadAsync(
    await fs.readFile(path.join(f.directory, 'export.zip')),
    { checkCRC32: true },
  );
  assert.equal(Object.keys(zip.files).length, 640);
  assert.deepEqual(
    await Object.values(zip.files).at(-1).async('nodebuffer'),
    f.data[0],
  );
});

test('overlapping exports open one save dialog and cancelling leaves the next export available', async (t) => {
  const f = await fixture(t);
  let release, notify;
  const dialogOpened = new Promise((resolve) => {
    notify = resolve;
  });
  f.state.choose = () => {
    notify();
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const pending = f.save();
  await dialogOpened;
  assert.deepEqual(await f.save(), { ok: false, code: 'PROJECT_BUSY' });
  release(undefined);
  assert.deepEqual(await pending, { ok: true, value: false });
  f.state.choose = async () => path.join(f.directory, 'next.zip');
  assert.deepEqual(await f.save(), { ok: true, value: true });
});
