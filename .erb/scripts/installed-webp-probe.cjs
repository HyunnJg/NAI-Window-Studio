const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function verifySelectedWebP(evaluate, pid, output, project, picks) {
  assert.ok(picks.length > 0 && picks.length < project.images.length);
  fs.mkdirSync(output);
  async function waitFor(expression) {
    for (let i = 0; i < 160; i++) {
      if (await evaluate(expression)) return;
      await delay(200);
    }
    throw Error('Conversion window did not reach ' + expression);
  }
  const dialog = 'document.querySelector("dialog.image-converter[open]")';
  async function button(label) {
    const find = '[...' + dialog + '.querySelectorAll("button")].find(b => b.textContent.trim() === ' +
      JSON.stringify(label) + ' && !b.matches(":disabled"))';
    await waitFor('!!(' + find + ')');
    await evaluate(find + '.click()');
  }
  const entry = 'document.querySelector("[data-testid=gallery-convert-picks]")';
  await waitFor(entry + ' && !' + entry + '.disabled');
  await evaluate(entry + '.click()');
  await waitFor('!!' + dialog);
  await waitFor(dialog + '.querySelector(".ic-preview img")?.naturalWidth > 0');
  await waitFor(dialog + '.querySelectorAll("li").length === ' + picks.length);
  const format = dialog + '.querySelector("select:has(option[value=webp])")';
  assert.equal(await evaluate(format + '.value'), 'webp');
  const rule = dialog + '.querySelector("select:has(option[value=recipe])")';
  await evaluate(rule + '.value = "scene"; ' + rule + '.dispatchEvent(new Event("change", { bubbles: true }))');
  await waitFor(rule + '.value === "scene"');
  // The lossless setting allows comparison of every decoded pixel with the selected PNG.
  await evaluate(dialog + '.querySelector("input[type=checkbox]").click()');
  const names = await evaluate('[...' + dialog + '.querySelectorAll("li > span:nth-child(2) small:first-child")].map(e => e.textContent.replace("예상 파일명 · ", ""))');
  assert.equal(names.length, picks.length);
  assert.ok(names.every(name => name.endsWith('.webp') && name === path.basename(name)));
  // Exercise the collision path without overwriting the earlier export.
  fs.writeFileSync(path.join(output, names[0]), 'earlier export', { flag: 'wx' });
  await button('저장 폴더 선택');
  try {
    await execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(__dirname, 'windows-conversion-folder.ps1'), '-AppProcessId', String(pid),
      '-Destination', output], { windowsHide: true, timeout: 45000 });
  } catch (error) {
    const status = await evaluate(dialog + '.querySelector("[role=status]").textContent');
    throw Error('Folder selection failed. Workspace message: ' + (status || '(none)'), { cause: error });
  }
  await button(picks.length + '장 변환');
  await waitFor(dialog + '.querySelector("[role=status]").textContent.includes(' +
    JSON.stringify('저장 ' + picks.length + '장 · 실패 0장') + ')');
  assert.equal(fs.readdirSync(output).length, picks.length + 1);
  assert.equal(fs.readFileSync(path.join(output, names[0]), 'utf8'), 'earlier export');
  const saved = await evaluate('[...' + dialog + '.querySelectorAll("[data-conversion-result]")].map(e => e.textContent)');
  const selected = project.images.filter(img => picks.includes(img.id));
  for (const [index, img] of selected.entries()) {
    assert.ok(saved[index].startsWith('저장됨 · '));
    const name = saved[index].slice('저장됨 · '.length);
    assert.equal(name, index === 0 ? names[0].slice(0, -5) + ' (2).webp' : names[index]);
    assert.equal(name, path.basename(name));
    assert.equal(path.extname(name), '.webp');
    const file = fs.readFileSync(path.join(output, name));
    assert.equal(file.toString('ascii', 0, 4), 'RIFF');
    assert.equal(file.toString('ascii', 8, 12), 'WEBP');
    const proof = await evaluate('(' + comparePixels.toString() + ')(' +
      [project.id, img.id, file.toString('base64')].map(v => JSON.stringify(v)).join(',') + ')');
    assert.equal(proof.sha, img.sha256);
    assert.ok(proof.sizeMatches && proof.meanError <= 1, 'WebP must depict its selected PNG');
    console.log('Verified selected WebP ' + (index + 1) + ' at ' + proof.width + 'x' + proof.height);
  }
  await button('닫기');
  const current = await evaluate('window.electron.projects.resultPicks(' + JSON.stringify(project.id) + ')');
  assert.deepEqual(current.value, picks);
};

// Runs in the installed renderer with Chromium's actual image decoders.
async function comparePixels(projectId, imageId, encoded) {
  const result = await window.electron.generation.image(projectId, imageId);
  if (!result.ok) throw Error('Original PNG unavailable');
  const original = new Uint8Array(result.value);
  const output = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
  async function decode(bytes, type) {
    const bitmap = await createImageBitmap(new Blob([bytes], { type }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  }
  const a = await decode(original, 'image/png'), b = await decode(output, 'image/webp');
  const sizeMatches = a.width === b.width && a.height === b.height;
  let error = 0;
  if (sizeMatches) for (let i = 0; i < a.data.length; i++) error += Math.abs(a.data[i] - b.data[i]);
  const hash = await crypto.subtle.digest('SHA-256', original);
  return { sizeMatches, width: b.width, height: b.height, meanError: error / a.data.length,
    sha: Array.from(new Uint8Array(hash), v => v.toString(16).padStart(2, '0')).join('') };
}
