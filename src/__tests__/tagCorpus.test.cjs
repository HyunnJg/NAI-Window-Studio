const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

test('desktop lookup data matches the reviewed tag corpus', () => {
  // The reviewed release data and its source are recorded in LICENSE_REVIEW.md.
  const expected =
    '0694958fe1d9383c8a5f7ce34a731ff2e66271aaf68b1c06610176cf1fd71c7c';
  const bytes = fs.readFileSync(
    path.resolve(__dirname, '../../release/app/data/db.csv'),
  );
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected);
});
