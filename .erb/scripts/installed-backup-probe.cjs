const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');

function workspaceUI(evaluate) {
  async function wait(expression) {
    for (let i = 0; i < 160; i++) {
      if (await evaluate(expression)) return;
      await delay(150);
    }
    throw Error('Installed backup check timed out at ' + expression);
  }
  async function click(selector) {
    const element = 'document.querySelector(' + JSON.stringify(selector) + ')';
    await wait(element + ' && !' + element + '.disabled');
    await evaluate(element + '.click()');
  }
  return { wait, click };
}

async function selectFolder(pid, folder) {
  await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
    path.join(__dirname, 'windows-conversion-folder.ps1'), '-AppProcessId', String(pid),
    '-Destination', folder], { windowsHide: true, timeout: 45000 });
}

async function exportProject(evaluate, pid, folder) {
  fs.mkdirSync(folder);
  const { wait, click } = workspaceUI(evaluate);
  await click('[data-testid=project-list]');
  await click('[data-testid=project-backup]');
  await wait('document.querySelector("[data-testid=project-backup-dialog] input:checked") !== null');
  await click('[data-testid=project-backup-write]');
  await selectFolder(pid, folder);
  await wait('document.querySelector("#workspace-backup-title")?.textContent === "완료"');
  await click('[data-testid=project-backup-dialog] header button');
  await click('[data-testid=project-dialog-close]');
  assert.equal(fs.readdirSync(folder).length, 1);
}

async function restoreProject(evaluate, pid, folder, expected) {
  const { wait, click } = workspaceUI(evaluate);
  const recipeKey = 'sdstudio.scene-recipes.v2';
  assert.deepEqual((await evaluate('window.electron.projects.list()')).value, []);
  assert.deepEqual((await evaluate('window.electron.promptLibrary.read()')).value.entries, []);
  assert.equal(await evaluate('localStorage.getItem(' + JSON.stringify(recipeKey) + ')'), null);
  await click('[data-testid=project-list]');
  await click('[data-testid=project-backup-restore]');
  const entries = fs.readdirSync(folder);
  assert.equal(entries.length, 1);
  await selectFolder(pid, path.join(folder, entries[0]));
  await click('[data-testid=project-backup-apply]');
  await wait('document.querySelector("#workspace-backup-title")?.textContent === "완료"');
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('[data-testid=project-backup-dialog] li'), li => li.textContent)"),
    expected.recipes.map(recipe => recipe.name));
  await click('[data-testid=project-backup-dialog] header button');
  await wait('document.querySelector("#workspace-project-name")?.value === ' + JSON.stringify(expected.project.name));
  const projects = (await evaluate('window.electron.projects.list()')).value;
  assert.equal(projects.length, 1);
  const id = projects[0].id;
  assert.notEqual(id, expected.project.id);
  const argument = JSON.stringify(id);
  const result = await evaluate('window.electron.projects.open(' + argument + ')');
  assert.deepEqual(result.value.project, { ...expected.project, id });
  assert.deepEqual((await evaluate('window.electron.projects.resultPicks(' + argument + ')')).value, expected.picks);
  assert.deepEqual(await evaluate('JSON.parse(localStorage.getItem(' + JSON.stringify(recipeKey) + '))'), expected.recipes);
  const library = (await evaluate('window.electron.promptLibrary.read()')).value.entries;
  const recipe = expected.recipes[0];
  const ids = new Set([recipe.styleId, ...recipe.characterIds]);
  assert.deepEqual(library, expected.library.entries.filter(preset => ids.has(preset.id)));
  await wait('document.querySelector("[data-testid=reference-card] img")?.naturalWidth > 0');
  return id;
}

async function prepareShot(evaluate, name) {
  const { wait, click } = workspaceUI(evaluate);
  const value = JSON.stringify(name);
  await wait('Array.from(document.querySelectorAll("[data-testid=scene-recipe] select option")).some(o=>o.value === ' + value + ')');
  await evaluate(`(() => {
    const el = document.querySelector('[data-testid=scene-recipe] select');
    el.value = ${value};
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const repeats = document.querySelector('#live-repeats');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(repeats, '1');
    repeats.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait('document.querySelector("[data-testid=scene-recipe]")?.textContent.includes("참조 추가분 5 Anlas")');
  const scenes = await evaluate("document.querySelector('#live-scene').length");
  await click('[data-testid=preview-recipe]');
  await wait('document.querySelector("[data-testid=shot-preview]")?.open');
  assert.equal(await evaluate('document.querySelectorAll("[data-shot-index]").length'), 1);
  const preview = await evaluate('document.querySelector("[data-testid=shot-preview]").innerText');
  assert.match(preview, /참조 1장 · 추가 5 Anlas/);
  assert.match(preview, /teal jacket/);
  assert.match(preview, /watercolor/);
  assert.equal(await evaluate("document.querySelector('#live-scene').length"), scenes);
  console.log('Restored recipe preview verified both presets, one reference and unchanged scene count.');
  await click('[data-testid=shot-review]');
  await wait('document.querySelectorAll("[data-testid=queue-confirm] li").length === 1');
  assert.match(await evaluate('document.querySelector("[data-testid=send-live-queue]").textContent'), /1회/);
}

module.exports = { exportProject, restoreProject, prepareShot, workspaceUI };
