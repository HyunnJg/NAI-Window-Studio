const assert = require('node:assert/strict');

module.exports = async ({ phase, evaluate, click, fill, until, checks }) => {
  const id = name => '[data-testid="' + name + '"]';
  const press = name => click(id(name));
  const contains = (name, text) => until(() => evaluate(
    `document.querySelector(${JSON.stringify(id(name))})?.textContent.includes(${JSON.stringify(text)})`,
  ));
  const exists = selector => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
  const keyField = id('provider-key-settings') + ' input[type=password]';
  const provider = async name => {
    await evaluate(`(() => {const s=document.querySelector('.vibe-api-settings .vibe-model-fields select');s.value=${JSON.stringify(name)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(() => exists(id('provider-key-settings') + ':enabled'));
  };
  const status = (await evaluate('window.electron.naiAuth.status()')).status;
  const open = async () => {
    await press('open-api-settings');
    await click('.vibe-api-settings summary');
    await until(() => exists(id('provider-key-settings') + ':enabled'));
  };
  await open();
  if (phase === 'credentials-reopen') {
    await contains('provider-key-status', '등록된 키 없음');
    if (status.secureStorageAvailable) {
      await contains('nai-auth-status', '기기에 암호화');
      await contains('nai-connection-result', '연결 확인 전');
      assert.equal(await exists('#nai-token-input'), false);
      await press('nai-auth-delete');
      await press('nai-auth-confirm-delete');
      await provider('openai');
      await contains('provider-key-status', '기기에 암호화');
      await contains('provider-connection-result', '연결 확인 전');
      assert.equal(await exists(keyField), false);
      await press('provider-delete');
      await press('provider-confirm-delete');
      await contains('provider-key-status', '등록된 키 없음');
      checks.push('device-encrypted NovelAI and OpenAI credentials survived a new process and were deleted explicitly');
    }
    await contains('nai-auth-status', '보관된 토큰 없음');
    await click('[aria-label="토큰 설정 닫기"]');
    checks.push('restart drops session credentials and check receipts, and reads the actual device storage state');
    return;
  }
  await click('#nai-session');
  await fill('#nai-token-input', 'synthetic-token');
  await press('nai-auth-save');
  await contains('nai-auth-status', '•••••••• · 이번 실행');
  assert.equal(await exists('#nai-token-input'), false);
  await press('nai-auth-check');
  await contains('nai-auth-notice', '이 기기에서');
  await contains('nai-connection-result', '연결 확인 전');
  await press('image-balance-read');
  await contains('image-balance-value', '조회한 잔액 12 Anlas');
  await contains('nai-connection-result', '성공');
  await press('image-balance-read');
  await contains('image-balance-value', '잔액 조회를 거부했습니다');
  await contains('nai-connection-result', '실패');
  await contains('nai-auth-status', '이번 실행');

  await fill(keyField, 'synthetic-key');
  await press('provider-save');
  await contains('provider-key-status', '•••••••• · 이번 실행');
  assert.equal(await exists(keyField), false);
  await press('probe-vibe');
  await contains('provider-connection-result', '성공');
  await press('probe-vibe');
  await contains('provider-connection-result', '실패');
  await click('[aria-label="토큰 설정 닫기"]');
  await open();
  await contains('provider-connection-result', '실패');
  await contains('nai-connection-result', '실패');
  checks.push('masked credentials stay registered after failed checks, with separate per-provider results when settings reopen');

  await press('provider-replace');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(keyField)}).value`), '');
  await fill(keyField, 'synthetic-replacement');
  await press('provider-save');
  await contains('provider-connection-result', '연결 확인 전');
  await press('provider-delete');
  await press('provider-confirm-delete');
  await contains('provider-key-status', '등록된 키 없음');
  await fill(keyField, 'synthetic-session');
  await press('provider-save');
  await contains('provider-key-status', '이번 실행');

  if (status.secureStorageAvailable) {
    await provider('openai');
    await fill(keyField, 'synthetic-device-key');
    await click(id('provider-key-settings') + ' input[type=checkbox]');
    await press('provider-save');
    await contains('provider-key-status', '기기에 암호화');
    await provider('gemini');
  }

  await press('nai-auth-replace');
  assert.equal(await evaluate("document.querySelector('#nai-token-input').value"), '');
  await fill('#nai-token-input', 'synthetic-replacement');
  if (status.secureStorageAvailable) await click('#nai-persistent');
  await press('nai-auth-save');
  await contains('nai-auth-status', status.secureStorageAvailable ? '기기에 암호화' : '이번 실행');
  await contains('nai-connection-result', '연결 확인 전');
  await click('[aria-label="토큰 설정 닫기"]');
  checks.push('replacement starts empty and clears old check results; confirmed deletion returns to registration');
};
