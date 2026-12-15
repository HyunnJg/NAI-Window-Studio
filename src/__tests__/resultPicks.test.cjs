const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ProjectStore } = require('../main/projects/projectStore');
const { registerProjects } = require('../main/projects/projectIpc');
const {
  createConnectedWorkspaceState,
} = require('../renderer/generation/connectedDraft');
const {
  snapshotWorkspaceScenes,
} = require('../renderer/preview/workspaceDraft');
const { png } = require('./fixtures/nai/png.cjs');

function fixture(t) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sdstudio-picks-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const store = new ProjectStore(profile);
  const draft = createConnectedWorkspaceState('v5');
  const scenes = snapshotWorkspaceScenes(draft);
  const content = {
    name: 'fixture',
    selectedSceneId: draft.selectedSceneId,
    scenes,
  };
  let snap = store.create(content);
  const id = snap.project.id;
  const input = {
    sceneId: draft.selectedSceneId,
    model: 'fixture',
    sampler: 'fixture',
    noiseSchedule: 'fixture',
    seed: 7,
    draft: scenes[0].draft,
  };
  for (let i = 0; i < 3; i++)
    snap = store.addPNG(id, snap.revision, input, png());
  return {
    profile,
    store,
    content,
    id,
    revision: snap.revision,
    ids: snap.project.images.map((i) => i.id),
  };
}

test('only chosen conversation data survives reload, isolated from project history and result picks', async (t) => {
  const { captureTurn } = require('../renderer/generation/vibeJournal');
  const { store, profile, id, revision, ids, content } = fixture(t);
  const history = store.history(id);
  const other = store.create({ ...content, name:'other' }).project.id;
  store.setResultPicks(id, revision, [ids[0]], true);
  const model = { name:'private', provider:'gemini', model:'gemini-flash', tier:'', extraBody:'private-body' };
  const entry = await captureTurn(content.scenes[0], model, 'blue sleeves', 'suggested');
  const turns = [{ ...entry, ticket:'private-ticket', model:{...entry.model,token:'private-token'},
    sharedInstruction:'private-shared', review:{ criteria:['face'], sources:[
      {kind:'file', number:4, name:'private-filename', sha256:'a'.repeat(64), bytes:'private-bytes'},
      {kind:'result', number:1, id:ids[0], sha256:'b'.repeat(64)},
    ], findings:[{number:1, verdict:'same', reason:'matches', header:'private-headers'}] } }];
  const save = {op:'save', title:'comparison', turns};
  const [first] = store.changeVibeThreads(id,revision,save);
  const file = path.join(profile,'projects-v1',id,'vibe-threads.v1.json');
  assert.doesNotMatch(fs.readFileSync(file,'utf8'), /private|ticket|sharedInstruction|extraBody|rates/);
  assert.deepEqual(first.turns[0].review.sources[0], {kind:'file',number:4});
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-backup-'));
  t.after(() => fs.rmSync(parent,{recursive:true,force:true}));
  const backup = path.join(parent, store.writeBackup(parent,id,revision,{recipes:[],presets:[]}));
  assert.equal(fs.existsSync(path.join(backup,'vibe-threads.v1.json')),false);
  const target = { id:'recipe-2', editable:'emotion', hash:'c'.repeat(64) };
  const suggestion = { repeats:0, cuts:[{ name:'private-name', setting:'private-locked', emotion:'joy' }] };
  const [revisionLog] = store.changeVibeThreads(id,revision,{op:'save',title:'revision',turns:[{...entry,target,suggestion}]});
  assert.doesNotMatch(fs.readFileSync(file,'utf8'), /private/);
  assert.equal(revisionLog.turns[0].suggestion.cuts[0].emotion,'joy');
  store.changeVibeThreads(id,revision,{op:'delete',id:revisionLog.id});
  assert.throws(() => store.changeVibeThreads(id,revision,save), {code:'PROJECT_CONFLICT'});
  assert.throws(() => store.changeVibeThreads(id,'e'.repeat(64),save), {code:'PROJECT_CONFLICT'});
  assert.throws(() => store.changeVibeThreads(id,revision,{...save,title:'bad',turns:[{...entry, outcome:'unknown'}]}));
  store.changeVibeThreads(id,revision,{op:'mark',id:first.id,turnId:entry.id,action:'picked'});
  store.trashProject(id);
  const reopened = new ProjectStore(profile);
  reopened.restoreProject(id);
  assert.equal(reopened.vibeThreads(id)[0].turns[0].action,'picked');
  assert.deepEqual(reopened.vibeThreads(other),[]);
  assert.throws(() => reopened.changeVibeThreads(other,reopened.open(other).revision,{op:'delete',id:first.id}));
  assert.deepEqual(reopened.changeVibeThreads(id,revision,{op:'delete',id:first.id}),[]);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'), /blue sleeves/);
  assert.equal(reopened.open(id).revision,revision);
  assert.deepEqual(reopened.history(id),history);
  assert.deepEqual(reopened.resultPicks(id),[ids[0]]);
  fs.writeFileSync(file,'not JSON');
  assert.throws(() => reopened.vibeThreads(id), {code:'PROJECT_CORRUPT'});
  assert.equal(reopened.open(id).project.images.length,3);
});

test('branch from a failed revision matches scene, cut, profile and images without restoring authority', async t => {
  const { captureTurn, branchAt, reviewRestore } = require('../renderer/generation/vibeJournal');
  const { content } = fixture(t);
  const scene = content.scenes[0];
  const model = { name:'local',provider:'compatible',model:'local-model',tier:'',extraBody:'',
    connection:{ baseUrl:'http://127.0.0.1:1234/v1',auth:'none',format:'chat' } };
  const previous = await captureTurn(scene,model,'a','suggested');
  const cut = {name:'A',setting:'day',emotion:'joy'};
  previous.suggestion = {cuts:[cut],repeats:2};
  const target = {id:'draft-1',editable:'emotion',...cut};
  const failed = await captureTurn(scene,model,'smile','failed',target);
  const later = await captureTurn(scene,model,'c','cancelled');
  const turns = [previous,failed,later];
  assert.doesNotMatch(JSON.stringify(turns), /127\.0\.0\.1|ticket|connection/);
  const fork = await branchAt(turns,1,scene,[],[model]);
  assert.equal(fork.mismatch,false);
  assert.deepEqual(fork.turns,[previous,failed]);
  assert.deepEqual(fork.target,target);
  assert.deepEqual(fork.draft,previous.suggestion);
  const stale = await branchAt(turns,1,{...scene,draft:{...scene.draft,prompt:'changed'}},[],[
    {...model,connection:{...model.connection,baseUrl:'http://localhost:11434/v1'}}
  ]);
  assert.equal(stale.mismatch,true);
  assert.equal(stale.target,undefined);
  assert.equal(stale.profile.connection.baseUrl,'');
  assert.equal(stale.source.instruction,'smile');
  const ref = { number:1, kind:'reference', sceneId:scene.id, id:'ref', sha256:'a'.repeat(64) };
  const result = { number:2, kind:'result', id:'result', sha256:'b'.repeat(64) };
  const old = {review:{sources:[ref,result,{kind:'file',number:3}]}};
  assert.deepEqual(reviewRestore(old,[{...ref,number:5}, result]),{base:5,selected:[2],missing:1});
  assert.deepEqual(reviewRestore(old,[{...ref,sceneId:'other'}, {...result,sha256:ref.sha256}]),
    {base:undefined,selected:[],missing:3});
});

test('picks survive reopening and project restore; each matching result UUID stays independent', (t) => {
  const { store, profile, id, revision, ids, content } = fixture(t);
  const history = store.history(id);
  assert.deepEqual(store.resultPicks(id), []);
  store.setResultPicks(id, revision, [ids[2], ids[0]], true);
  store.setResultPicks(id, revision, [ids[0]], false);
  assert.deepEqual(store.history(id), history);
  assert.equal(store.open(id).revision, revision);
  const picksFile = path.join(profile, 'projects-v1', id, 'result-picks.v1.json');
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(picksFile, later, later);
  assert.equal(store.list()[0].modifiedAt, fs.statSync(picksFile).mtimeMs);
  store.trashProject(id);
  const reopened = new ProjectStore(profile);
  reopened.restoreProject(id);
  assert.deepEqual(reopened.resultPicks(id), [ids[2]]);
  const copy = reopened.copy(id, revision, content);
  assert.deepEqual(reopened.resultPicks(copy.project.id), [ids[2]]);
  reopened.setResultPicks(copy.project.id, copy.revision, [ids[2]], false);
  assert.deepEqual(reopened.resultPicks(id), [ids[2]]);
  assert.deepEqual(
    reopened.resultPicks(reopened.create(content, id).project.id),
    [],
  );
});

test('all 640 picks can be reopened, copied and edited independently', (t) => {
  const { store, profile, id, content } = fixture(t);
  const { project } = store.open(id);
  const original = project.images[0];
  project.images = Array.from({ length: 640 }, () => ({
    ...original,
    id: randomUUID(),
  }));
  fs.writeFileSync(
    path.join(profile, 'projects-v1', id, 'project.json'),
    JSON.stringify(project),
  );
  const { revision } = store.readManifest(id);
  const ids = project.images.map((image) => image.id);
  store.setResultPicks(id, revision, ids, true);
  const reopened = new ProjectStore(profile);
  assert.deepEqual(reopened.resultPicks(id), ids);
  const copy = reopened.copy(id, revision, content);
  assert.deepEqual(reopened.resultPicks(copy.project.id), ids);
  assert.deepEqual(
    reopened.setResultPicks(copy.project.id, copy.revision, [ids[0]], false),
    ids.slice(1),
  );
  assert.deepEqual(reopened.resultPicks(id), ids);
});

test('hidden picks survive restore, emptied picks are omitted, and history recovery starts a separate selection', (t) => {
  const { store, id, revision, ids } = fixture(t);
  store.setResultPicks(id, revision, ids, true);
  const hidden = store.setImageDeleted(id, revision, ids[1], true);
  assert.throws(
    () => store.setResultPicks(id, hidden.revision, [ids[1]], false),
    { code: 'PROJECT_NOT_FOUND' },
  );
  const restored = store.setImageDeleted(id, hidden.revision, ids[1], false);
  assert.deepEqual(store.resultPicks(id), ids);
  const again = store.setImageDeleted(id, restored.revision, ids[1], true);
  const emptied = store.emptyResultTrash(id, again.revision, true);
  assert.deepEqual(store.resultPicks(id), [ids[0], ids[2]]);
  assert.throws(
    () => store.setResultPicks(id, again.revision, [ids[0]], false),
    { code: 'PROJECT_CONFLICT' },
  );
  store.setResultPicks(id, emptied.snapshot.revision, [ids[0]], false);
  assert.deepEqual(store.resultPicks(store.recover(id, revision).project.id), []);
});

test('untrusted calls, invalid selection and damaged selection file preserve disk state', async (t) => {
  const { store, profile, id, ids, revision } = fixture(t);
  const handlers = new Map();
  registerProjects(
    { handle: (name, fn) => handlers.set(name, fn) },
    store,
    () => false,
  );
  assert.deepEqual(
    await handlers.get('workspace-project-set-result-picks')(
      {},
      id,
      revision,
      ids,
      true,
    ),
    { ok: false, code: 'PROJECT_UNTRUSTED' },
  );
  assert.throws(
    () => store.setResultPicks(id, revision, [ids[0], ids[0]], true),
    { code: 'PROJECT_INPUT' },
  );
  assert.throws(
    () =>
      store.setResultPicks(
        id,
        revision,
        [...ids, require('node:crypto').randomUUID()],
        true,
      ),
    { code: 'PROJECT_NOT_FOUND' },
  );
  assert.deepEqual(store.resultPicks(id), []);
  const file = path.join(profile, 'projects-v1', id, 'result-picks.v1.json');
  fs.writeFileSync(file, '{');
  assert.throws(() => store.setResultPicks(id, revision, ids, true), {
    code: 'PROJECT_CORRUPT',
  });
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
  assert.equal(store.open(id).project.images.length, 3);
});
