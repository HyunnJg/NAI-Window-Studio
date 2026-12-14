const test = require('node:test');
const assert = require('node:assert/strict');
const {
  reviewTargets, verifyReviewTargets, retakePlan, unpickedTargets, additionalPicks,
} = require('../renderer/generation/reviewActions');

const images = ['happy', 'happy', 'sad', 'sad', 'flustered', 'flustered'].map((sceneId, i) => ({
  id: 'shot-' + i, sceneId, sha256: 'digest-' + i,
  naming: { shot: i + 1, characterId: 'A', emotionId: sceneId },
}));
const sources = images.map((image, i) => ({ kind: 'result', number: i + 1, id: image.id, sha256: image.sha256 }));
const scenes = ['happy', 'sad', 'flustered'];
const { reviewLayout, targetsPerSheet } = require('../vibeReview');

test('review picker waits for picks and uses only the latest snapshot when it opens', () => {
  const selected = images.slice(0, 2);
  assert.deepEqual(additionalPicks(selected, undefined), []);
  assert.deepEqual(additionalPicks(selected, new Set(['shot-0'])), [images[1]]);
  assert.deepEqual(additionalPicks(selected, new Set(['shot-1'])), [images[0]]);
  assert.deepEqual(additionalPicks(selected, new Set()), selected);
});

test('each review thumbnail stays in its own comparison tile, including a partial last page', () => {
  for (let total = 1; total <= 24; total++) {
    for (let page = 0; page < Math.ceil(total / targetsPerSheet); page++) {
      const layout = reviewLayout(total, page);
      const tiles = [];
      for (let i = 0; i < Math.min(targetsPerSheet, total - page * targetsPerSheet); i++) {
        const t = layout.target(i);
        assert.ok(t.x > layout.left && t.y >= 52);
        assert.ok(t.x + t.width <= layout.sheetWidth && t.y + t.height <= layout.height);
        assert.ok(tiles.every(p => p.x + p.width <= t.x || p.y + p.height <= t.y));
        tiles.push(t);
      }
    }
  }
});

test('retake counts distinct results per original scene, preserving order, names and human picks', () => {
  const before = structuredClone(images);
  const selected = reviewTargets([sources[5], sources[4], sources[4]], [...images].reverse());
  assert.deepEqual(retakePlan(selected, scenes), { ids: ['flustered'], repeats: '2', total: 2 });
  assert.deepEqual(retakePlan(images, scenes), { ids: scenes, repeats: '2', total: 6 });
  const manual = new Set(['shot-0', 'shot-3']);
  assert.deepEqual(unpickedTargets(images, images, manual), ['shot-4', 'shot-5']);
  manual.add('shot-5');
  assert.deepEqual(unpickedTargets(selected, images, manual), []);
  assert.deepEqual([...manual], ['shot-0', 'shot-3', 'shot-5']);
  assert.deepEqual(images, before);
});

test('mixed scene counts require an explicit uniform count and remain subject to the queue limit', () => {
  const selected = [images[5], images[0], images[1]];
  assert.deepEqual(retakePlan(selected, scenes), { ids: ['happy', 'flustered'], repeats: '', total: 0 });
  assert.equal(retakePlan(selected, scenes, '2').total, 4);
  for (const value of ['0', '-2', '1.5', '31', '']) assert.equal(retakePlan(selected, scenes, value).total, 0);
  assert.equal(retakePlan(selected, scenes.slice(0, 2)), undefined);
});

test('missing, replaced, referenced and local files are never applied to project results', () => {
  for (const item of [
    { ...sources[0], id: 'missing' }, { ...sources[0], sha256: 'replaced' },
    { ...sources[0], kind: 'reference' }, { ...sources[0], kind: 'file' },
  ]) assert.throws(() => reviewTargets([item], images));
});

test('stale review rejects a project switch, cancellation or a trashed original during the read', async () => {
  for (const reason of ['cancelled', 'missing', 'changed']) {
    const calls = [];
    let current = reason !== 'cancelled';
    const client = {
      async image(...args) {
        calls.push(args);
        if (reason === 'changed') current = false;
        return reason === 'missing' ? { ok: false } : { ok: true, value: new Uint8Array([1]) };
      },
    };
    await assert.rejects(verifyReviewTargets('project', 'rev', images, client, () => current));
    assert.deepEqual(calls, reason === 'cancelled' ? [] : [['project', 'shot-0', 'rev']]);
  }
});
