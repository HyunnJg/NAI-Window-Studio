// Installed-app test. Supply temporary destinations in place of native folder chooser input.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { dialog } = require('electron');

module.exports = async ({ evaluate, projectId, imageId }) => {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-export-')));
  const choose = dialog.showOpenDialog;
  let destination = folder;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [destination] });
  async function value(expression) {
    const reply = await evaluate(expression);
    assert.ok(reply.ok, reply.code ?? reply.message);
    return reply.value;
  }
  try {
    const project = JSON.stringify(projectId);
    const original = await value(`window.electron.projects.open(${project})`);
    const backup = await value(`window.electron.projects.backupWorkspace(${project}, ${JSON.stringify(original.revision)}, [])`);
    destination = path.join(folder, backup);
    const preview = await value('window.electron.projects.inspectBackup()');
    const restored = await value(`window.electron.projects.restoreBackup(${JSON.stringify(preview.ticket)})`);
    assert.notEqual(restored.project.id, projectId);
    assert.deepEqual(restored.project.images, original.project.images);
    assert.deepEqual(restored.project.scenes, original.project.scenes);
    const restoredId = JSON.stringify(restored.project.id);
    assert.deepEqual(await value(`window.electron.projects.resultPicks(${restoredId})`), [imageId]);
    destination = folder;
    const output = await value('window.electron.imageConversion.folder()');
    const source = { projectId: restored.project.id, imageId, name: 'restored-cut' };
    for (const format of ['png', 'webp']) {
      const options = { format, quality: 85, method: 4, lossless: true, compression: 6, keepMetadata: false };
      const filename = await value(`window.electron.imageConversion.convert(${JSON.stringify(output.token)}, ${JSON.stringify(source)}, ${JSON.stringify(options)})`);
      const bytes = fs.readFileSync(path.join(folder, filename));
      // Decode the installed app's output independently with the checkout's sharp.
      const sharp = require('../../release/app/node_modules/sharp');
      const metadata = await sharp(bytes).metadata();
      assert.equal(metadata.format, format);
      assert.equal(metadata.width, 2);
    }
  } finally {
    dialog.showOpenDialog = choose;
    fs.rmSync(folder, { recursive: true, force: true });
  }
};
