const assert = require('node:assert/strict');

module.exports = async function verifyBlankSituationLayout(evaluate) {
  // Read coordinates relative to the row so scrolling does not affect the comparison.
  const position = () => evaluate(`(() => {
    const remove = document.querySelector('[data-testid=remove-recipe-row]');
    const row = remove.getBoundingClientRect();
    const save = document.querySelector('[data-testid=save-recipe]').getBoundingClientRect();
    return { disabled: remove.disabled, xy: [save.left - row.left, save.top - row.top] };
  })()`);
  const setName = value => evaluate(`(() => {
    const row = document.querySelector('[data-testid=remove-recipe-row]').closest('fieldset');
    const input = row.querySelector('input[maxlength="120"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const before = await position();
  assert.equal(before.disabled, true);
  await setName('evening');
  assert.deepEqual(await position(), { disabled: false, xy: before.xy });
  await setName('');
  assert.deepEqual(await position(), before);
};
