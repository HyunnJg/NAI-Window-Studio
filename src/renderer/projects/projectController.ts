import { tx, interfaceLanguage } from '../../interfaceLanguage';
import {
  ProjectError,
  remainingProjectBytes,
  PROJECT_LIMITS,
} from '../../workspaceProject';
import type { ResultNameSource } from '../../resultNaming';
import type { EditTool } from '../../directorTools';
import { REFERENCE_COUNT_NOTICE } from '../../workspaceReference';
import type {
  ProjectClient,
  EditedCut,
  ProjectContent,
  ProjectSnapshot,
  ProjectListing,
  ProjectImage,
  ProjectErrorCode,
  ProjectReply,
} from '../../workspaceProject';
import { snapshotWorkspaceScenes } from '../preview/workspaceDraft';
import type { WorkspaceState } from '../preview/workspaceDraft';
import type { SceneRecipe } from '../generation/sceneRecipe';
import {
  mergeBackupRecipes,
  readRecipes,
  writeRecipes,
} from '../generation/savedRecipes';

function restoredSceneName(source: string | undefined, cut: number, seed: number) {
  // This suffix is part of the saved scene name and the restoration grammar.
  const label = `컷 ${cut} · 시드 ${seed}`;
  // Earlier versions could append the same caption format on every restoration.
  const name = source?.trim().replace(
    /(?:(?:^| · )컷 [1-9]\d* · 시드 (?:0|[1-9]\d*))+$/u,
    '',
  );
  if (!name) return label;
  const suffix = ` · ${label}`;
  if (name.length + suffix.length <= PROJECT_LIMITS.sceneNameLength)
    return name + suffix;

  // Recipe names end with the emotion or situation. Keep that end intact.
  const start = name.length + suffix.length + 1 - PROJECT_LIMITS.sceneNameLength;
  for (const { index } of new Intl.Segmenter('ko').segment(name)) {
    if (index >= start) return `…${name.slice(index)}${suffix}`;
  }
  return label;
}

export const projectErrorMessage = (code: ProjectErrorCode): string =>
  ({
    PROJECT_INPUT:
      tx('프로젝트 입력 형식을 확인해 주세요. 현재 편집은 유지됩니다.'),
    PROJECT_VERSION:
      tx('더 새로운 형식입니다. 원본을 수정하지 않습니다. 이력에서 별도 복사본을 복구할 수 있습니다.'),
    PROJECT_CORRUPT:
      tx('프로젝트 형식 또는 일부 이미지 파일이 없거나 다릅니다. 최근 생성은 정상 저장됐을 수 있습니다. 원본을 보존하고 유효한 이력의 복사 복구를 확인해 주세요. 분실된 PNG는 이력만으로 복원할 수 없습니다.'),
    PROJECT_NOT_FOUND: tx('프로젝트를 찾지 못했습니다. 목록을 새로 확인해 주세요.'),
    PROJECT_CONFLICT:
      tx('다른 저장이 반영됐을 수 있습니다. 현재 편집을 유지한 채 다시 열거나 입력만 새 프로젝트로 저장하세요.'),
    PROJECT_BUSY:
      tx('다른 저장 또는 이전 종료의 잠금이 남아 있습니다. 잠금을 지우지 않고 새 복사본으로 계속할 수 있습니다.'),
    PROJECT_SERVICE_STOPPED:
      tx('저장 기능이 중지됐습니다. 입력은 유지됩니다. 저장 기능 다시 시작 후 목록을 확인하세요. 이전 저장은 자동 재시도하지 않습니다.'),
    PROJECT_IO:
      tx('저장 결과를 확정하지 못했습니다. 교체됐을 수도 있으니 다시 열어 확인하세요. 현재 편집은 유지됩니다.'),
    PROJECT_REFERENCE_COUNT: REFERENCE_COUNT_NOTICE(),
    PROJECT_IMAGE_TOO_LARGE:
      tx('전송용 PNG가 5 MiB를 초과합니다. 다른 이미지를 선택하세요.'),
    PROJECT_LIMIT:
      tx('보관 한도에 도달했습니다. 이력을 지우지 않고 새 복사본으로 계속하거나 입력만 새 프로젝트로 저장하세요.'),
    PROJECT_RESULT_LIMIT:
      tx('휴지통을 포함해 결과는 {0}장까지 보관할 수 있습니다. 요청한 장수를 담을 자리가 부족합니다.', PROJECT_LIMITS.results),
    PROJECT_GENERATION_SPACE:
      tx('결과·참조 자산의 {0} MiB 한도에서 다음 PNG에 필요한 여유 공간 32 MiB를 확보할 수 없습니다.', (PROJECT_LIMITS.totalPNGBytes / (1024 * 1024)).toLocaleString(interfaceLanguage())),
    PROJECT_HISTORY_LIMIT:
      tx('이 프로젝트의 저장 이력 1,000개를 모두 사용했습니다. 입력만 새 프로젝트로 복사해 계속할 수 있습니다.'),
    PROJECT_UNTRUSTED: tx('현재 창에서는 프로젝트에 접근할 수 없습니다.'),
    PROJECT_BACKUP_PRESET_CONFLICT:
      tx('백업의 프리셋과 이 작업실의 프리셋이 충돌합니다. 기존 프리셋을 보존하려면 별도 작업실에서 복원하세요.'),
    PROJECT_BACKUP_TRASH_CONFLICT:
      tx('이 백업의 복원본이 프로젝트 휴지통에 있습니다. 프로젝트 열기에서 휴지통을 확인하거나 새 프로필에 백업을 복원하세요.'),
    PROJECT_DISK_FULL:
      tx('저장 공간이 부족합니다. 백업은 다른 드라이브를 선택하거나, 복원은 작업실 프로필이 있는 드라이브의 공간을 확보한 뒤 다시 시도하세요.'),
    PROJECT_BACKUP_DEPENDENCY:
      tx('선택한 촬영 조합에 필요한 프리셋이나 참조를 찾을 수 없습니다. 백업할 때는 다른 프로젝트의 조합을 제외하거나 조합의 연결을 확인하세요.'),
  })[code];
function unwrap<T>(reply: ProjectReply<T>): T {
  if (!reply.ok) throw new ProjectError(reply.code);
  return reply.value;
}
type BackupDialog =
  | { kind: 'export'; recipes: SceneRecipe[] }
  | { kind: 'import'; ticket: string; name: string; recipes: SceneRecipe[] }
  | { kind: 'retry'; recipes: SceneRecipe[] }
  | { kind: 'done'; message: string; restoredRecipes?: string[] };

export interface ProjectView {
  inputEpoch: number;
  name: string;
  id?: string;
  revision?: string;
  baseline: string;
  images: number;
  remainingBytes: number;
  exportNameSource?: ResultNameSource;
  imageRecords: ProjectImage[];
  trashedImages: ProjectImage[];
  showTrash: boolean;
  lastTrashedProject?: ProjectListing;
  batchNotice?: string;
  operation: string;
  message: string;
  error?: ProjectErrorCode;
  panel: boolean;
  projects: ProjectListing[];
  history: string[];
  target: string;
  confirm?: string;
  backupDialog?: BackupDialog;
  backupNotice?: string;
  backupProgress?: string;
  restoredLibraryEpoch: number;
}
interface Options {
  client?: ProjectClient;
  workspace: () => WorkspaceState;
  busy: () => boolean;
  apply: (snapshot: ProjectSnapshot) => void;
  reset: () => void;
}
export class ProjectController {
  private state: ProjectView;

  private listeners = new Set<() => void>();

  private continuation?: () => Promise<void>;

  private cancelled?: () => void;

  constructor(private readonly options: Options) {
    this.state = {
      inputEpoch: 0,
      restoredLibraryEpoch: 0,
      name: '새 프로젝트',
      baseline: '',
      images: 0,
      remainingBytes: PROJECT_LIMITS.totalPNGBytes,
      imageRecords: [],
      trashedImages: [],
      showTrash: false,
      operation: '',
      message: tx('입력·씬은 명시적으로 저장합니다. 예제 SVG·대기열은 임시입니다.'),
      panel: false,
      projects: [],
      history: [],
      target: '',
    };
    this.state.baseline = this.fingerprint();
  }

  getSnapshot = () => this.state;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private update(patch: Partial<ProjectView>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  content(): ProjectContent {
    return {
      name: this.state.name,
      selectedSceneId: this.options.workspace().selectedSceneId,
      scenes: snapshotWorkspaceScenes(this.options.workspace()),
    };
  }

  private fingerprint() {
    return JSON.stringify(this.content());
  }

  dirty() {
    return this.fingerprint() !== this.state.baseline;
  }

  reportError(code: ProjectErrorCode) {
    this.update({ error: code, message: projectErrorMessage(code) });
  }

  available() {
    return !!this.options.client;
  }

  setName(name: string) {
    if (!this.state.operation) this.update({ name });
  }

  private async execute(label: string, action: () => Promise<void>) {
    if (this.state.operation || this.options.busy()) {
      this.update({
        message: tx('예약·실행 중인 작업을 마치거나 비운 뒤 진행해 주세요.'),
      });
      return false;
    }
    this.update({
      operation: label,
      error: undefined,
    });
    try {
      await action();
      return true;
    } catch (error) {
      const code = error instanceof ProjectError ? error.code : 'PROJECT_IO';
      this.update({ error: code, message: projectErrorMessage(code) });
      return false;
    } finally {
      this.update({ operation: '' });
    }
  }

  private client() {
    if (!this.options.client) throw new ProjectError('PROJECT_UNTRUSTED');
    return this.options.client;
  }

  private executeBackup(label: string, action: () => Promise<void>) {
    return this.execute(label, async () => {
      const stop = this.client().onBackupProgress?.((completed, total) => {
        this.update({ backupProgress: tx('{0} · 이미지 파일 {1}/{2}', label, completed, total) });
      });
      try {
        this.update({ backupProgress: label });
        await action();
      } finally {
        stop?.();
        this.update({ backupProgress: undefined });
      }
    });
  }

  private bind(snapshot: ProjectSnapshot, baseline: string) {
    const records = structuredClone(snapshot.project.images);
    const hidden = new Set(snapshot.project.trashedImageIds);
    const visible = records.filter(image => !hidden.has(image.id));
    this.update({
      id: snapshot.project.id,
      revision: snapshot.revision,
      remainingBytes: remainingProjectBytes(snapshot.project),
      images: visible.length,
      imageRecords: visible,
      trashedImages: records.filter(image => hidden.has(image.id)),
      exportNameSource: {
        images: records,
        scenes: snapshot.project.scenes.map(({ id, name }) => ({ id, name })),
      },
      baseline,
      message:
        tx('입력·씬 저장됨 · 기존 PNG 기록 유지 · 대기열은 저장하지 않습니다.'),
      error: undefined,
    });
  }

  acceptGenerated(snapshot: ProjectSnapshot, asNewProject = false) {
    if (snapshot.project.id !== this.state.id) {
      if (!asNewProject) throw new ProjectError('PROJECT_CONFLICT');
      this.options.apply(snapshot);
      this.update({
        inputEpoch: this.state.inputEpoch + 1,
        name: snapshot.project.name,
      });
    }
    const { name, selectedSceneId, scenes } = snapshot.project;
    this.bind(snapshot, JSON.stringify({ name, selectedSceneId, scenes }));
    if (this.dirty())
      this.update({
        message:
          tx('생성 결과를 저장했습니다. 현재 편집과 저장된 입력이 달라 미저장 상태로 유지합니다.'),
      });
  }

  async restartStorage() {
    return this.execute(tx('저장 기능 다시 시작 중'), async () => {
      unwrap(await this.client().restartStorage());
      this.update({
        message:
          tx('저장 기능을 다시 시작했습니다. 이전 저장의 완료 여부는 목록/열기로 확인하세요. 이전 요청은 다시 보내지 않았습니다. 저장이 중간에 끊겼다면 새 복사본으로 계속해야 할 수 있습니다.'),
        error: undefined,
      });
    });
  }

  private async saveInput() {
    const content = this.content();
    const baseline = JSON.stringify(content);
    const result = this.state.id
      ? await this.client().save(this.state.id, this.state.revision!, content)
      : await this.client().create(content);
    this.bind(unwrap(result), baseline);
  }

  async save() {
    return this.execute(tx('저장 중'), () => this.saveInput());
  }

  canBackup() {
    return !!this.options.client?.backupWorkspace;
  }

  canRestoreBackup() {
    return (
      !!this.options.client?.inspectBackup &&
      !!this.options.client?.restoreBackup
    );
  }

  closeBackup() {
    if (this.state.operation || this.state.confirm) return;
    this.update({ backupDialog: undefined, backupNotice: undefined });
    if (this.state.panel) void this.list(this.state.showTrash);
  }

  async chooseBackupRecipes() {
    return this.execute(tx('촬영 조합 읽는 중'), async () => {
      try {
        this.update({
          backupDialog: { kind: 'export', recipes: readRecipes() },
          backupNotice: undefined,
        });
      } catch {
        this.update({
          backupDialog: { kind: 'export', recipes: [] },
          backupNotice:
            tx('저장한 촬영 조합을 읽지 못했습니다. 계속하면 조합을 제외하고 프로젝트를 백업합니다.'),
        });
      }
    });
  }

  async exportBackup(recipes: SceneRecipe[]) {
    return this.executeBackup(tx('프로젝트 백업 중'), async () => {
      const client = this.client();
      if (this.state.backupDialog?.kind !== 'export' || !client.backupWorkspace)
        throw new ProjectError('PROJECT_INPUT');
      if (this.dirty() || !this.state.id) await this.saveInput();
      const { id, revision } = this.state;
      if (!id || !revision || this.dirty())
        throw new ProjectError('PROJECT_CONFLICT');
      const folder = unwrap(
        await client.backupWorkspace(id, revision, recipes),
      );
      if (folder)
        this.update({
          backupNotice: undefined,
          backupDialog: {
            kind: 'done',
            message: tx('‘{0}’ 폴더에 백업했습니다.', folder),
          },
        });
    });
  }

  async inspectBackup() {
    return this.executeBackup(tx('백업 확인 중'), async () => {
      const client = this.client();
      if (!client.inspectBackup) throw new ProjectError('PROJECT_INPUT');
      const contents = unwrap(await client.inspectBackup());
      if (contents)
        this.update({
          backupDialog: { kind: 'import', ...contents },
          backupNotice: undefined,
        });
    });
  }

  async importBackup() {
    const backup = this.state.backupDialog;
    if (backup?.kind !== 'import') return;
    await this.guard(tx('백업에서 새 프로젝트 열기'), async () => {
      await this.executeBackup(tx('프로젝트 복원 중'), async () => {
        const client = this.client();
        if (this.state.backupDialog !== backup || !client.restoreBackup)
          throw new ProjectError('PROJECT_CONFLICT');
        this.update({ backupNotice: undefined });
        try {
          if (backup.recipes.length)
            mergeBackupRecipes(readRecipes(), backup.recipes);
        } catch (error) {
          this.update({
            backupNotice:
              error instanceof ProjectError && error.code === 'PROJECT_CONFLICT'
                ? tx('같은 이름에 내용이 다른 촬영 조합이 있습니다. 복원을 취소하고 기존 조합을 다른 이름으로 보관한 뒤 충돌하는 이름을 정리해 주세요.')
                : tx('작업실에 저장된 촬영 조합을 읽지 못했습니다. 기존 조합을 확인한 뒤 다시 시도해 주세요.'),
          });
          return;
        }
        const originalInput = this.fingerprint();
        const snapshot = unwrap(await client.restoreBackup(backup.ticket));
        // Re-read after the native operation to preserve recipes saved in the meantime.
        const complete = this.storeBackupRecipes(backup.recipes);
        const open =
          originalInput === this.fingerprint() && !this.options.busy();
        if (open) await this.replace(snapshot);
        const result = open
          ? tx('‘{0}’ 프로젝트를 열었습니다.', snapshot.project.name)
          : tx('현재 작업을 유지했습니다. ‘{0}’ 복원본은 프로젝트 목록에서 열 수 있습니다.', snapshot.project.name);
        this.update({
          restoredLibraryEpoch: this.state.restoredLibraryEpoch + 1,
          backupDialog: complete
            ? {
                kind: 'done',
                message: result,
                restoredRecipes: backup.recipes.map(recipe => recipe.name),
              }
            : { kind: 'retry', recipes: backup.recipes },
        });
      });
    });
  }

  private storeBackupRecipes(recipes: SceneRecipe[]) {
    if (!recipes.length) return true;
    try {
      const current = readRecipes();
      const merged = mergeBackupRecipes(current, recipes);
      if (merged.length !== current.length)
        writeRecipes(merged);
      return true;
    } catch (error) {
      this.update({
        backupNotice:
          error instanceof ProjectError && error.code === 'PROJECT_CONFLICT'
            ? tx('복원하는 동안 같은 이름의 다른 조합이 저장됐습니다.')
            : tx('촬영 조합을 저장하지 못했습니다. 작업실 저장 공간을 확인해 주세요.'),
      });
      return false;
    }
  }

  async retryBackupRecipes() {
    return this.execute(tx('촬영 조합 다시 저장 중'), async () => {
      const backup = this.state.backupDialog;
      if (backup?.kind !== 'retry') throw new ProjectError('PROJECT_INPUT');
      if (this.storeBackupRecipes(backup.recipes))
        this.update({
          restoredLibraryEpoch: this.state.restoredLibraryEpoch + 1,
          backupNotice: undefined,
          backupDialog: { kind: 'done', message: tx('촬영 조합을 다시 저장했습니다.'), restoredRecipes: backup.recipes.map(recipe => recipe.name) },
        });
    });
  }

  async addEditedCuts(sceneId: string, sourceId: string | undefined, tool: EditTool, cuts: EditedCut[]) {
    return this.execute(tx('편집본 저장 중'), async () => {
      if (!this.state.id || this.dirty()) await this.saveInput();
      const snapshot = unwrap(await this.client().addEditedCuts(this.state.id!, this.state.revision!, sceneId, sourceId, tool, cuts));
      this.acceptGenerated(snapshot);
    });
  }

  async createSceneFromResult(imageId: string) {
    return this.execute(tx('컷 입력으로 씬 저장 중'), async () => {
      const { id, revision, imageRecords } = this.state;
      const index = imageRecords.findIndex((image) => image.id === imageId);
      const image = imageRecords[index];
      if (!id || !revision || !image || image.origin)
        throw new ProjectError('PROJECT_INPUT');
      const editor = this.options.workspace();
      const content = this.content();
      if (content.scenes.length >= PROJECT_LIMITS.scenes)
        throw new ProjectError('PROJECT_LIMIT');
      const scene = {
        id: crypto.randomUUID(),
        name: restoredSceneName(
          content.scenes.find((item) => item.id === image.sceneId)?.name,
          index + 1,
          image.seed,
        ),
        draft: {
          ...structuredClone(image.draft),
          seedMode: 'fixed' as const,
          seed: String(image.seed),
        },
      };
      content.scenes.push(scene);
      content.selectedSceneId = scene.id;
      const saved = unwrap(await this.client().save(id, revision, content));
      // Keep editor changes that arrived while the revision was being written.
      const scenes =
        this.options.workspace() === editor
          ? saved.project.scenes
          : [...this.content().scenes, scene];
      this.options.apply({ ...saved, project: { ...saved.project, scenes } });
      this.bind(saved, JSON.stringify(content));
      this.update({
        message: tx('새 씬을 저장했습니다. 시드 {0} 고정 · 와일드카드는 이 컷의 선택값 사용', image.seed),
      });
    });
  }

  async copy(inputOnly = false) {
    return this.execute(tx('복사 중'), async () => {
      const content = this.content();
      const baseline = JSON.stringify(content);
      const result =
        !inputOnly && this.state.id
          ? await this.client().copy(
              this.state.id,
              this.state.revision!,
              content,
            )
          : await this.client().create(content, this.state.id);
      this.bind(unwrap(result), baseline);
      this.update({
        panel: false,
        message: inputOnly
          ? tx('입력·씬만 새 프로젝트에 저장했습니다. 이전 PNG는 복사하지 않았습니다.')
          : tx('새 복사본에 저장했습니다. 원본·이력·잠금은 그대로입니다.'),
      });
    });
  }

  async list(showTrash = false) {
    return this.execute(tx('목록 읽는 중'), async () => {
      this.update({ panel: true, showTrash, batchNotice: undefined,
        projects: this.state.panel && this.state.showTrash === showTrash ? this.state.projects : [],
        target: '', history: [] });
      try {
        this.update({
          projects: unwrap(
            await (showTrash ? this.client().listTrash() : this.client().list()),
          ),
        });
      } catch (error) {
        this.update({ projects: [] });
        throw error;
      }
    });
  }

  closePanel() {
    if (!this.state.operation) this.update({ panel: false });
  }

  async inspect(id: string) {
    if (this.state.target === id && !this.state.operation) {
      this.update({ target: '', history: [] });
      return true;
    }
    return this.execute(tx('이력 읽는 중'), async () => {
      this.update({
        target: id,
        history: unwrap(await this.client().history(id)),
        message: tx('목록 정보만 확인했습니다. 열 때 PNG 무결성을 검사합니다.'),
      });
    });
  }

  private async replace(snapshot: ProjectSnapshot) {
    if (this.options.busy()) throw new ProjectError('PROJECT_BUSY');
    this.options.apply(snapshot);
    const content = {
      name: snapshot.project.name,
      selectedSceneId: snapshot.project.selectedSceneId,
      scenes: snapshot.project.scenes,
    };
    this.update({
      inputEpoch: this.state.inputEpoch + 1,
      name: content.name,
      panel: false,
      target: '',
      history: [],
    });
    this.bind(snapshot, JSON.stringify(content));
  }

  private async guard(
    label: string,
    action: () => Promise<void>,
    cancelled?: () => void,
  ) {
    if (this.state.confirm || this.state.operation || this.options.busy()) {
      cancelled?.();
      this.update({ message: tx('현재 작업 또는 확인을 마친 뒤 진행해 주세요.') });
      return;
    }
    if (this.dirty()) {
      this.continuation = action;
      this.cancelled = cancelled;
      this.update({ confirm: label });
      return;
    }
    await action();
  }

  private resetInput(keepPanel = false) {
    this.options.reset();
    const initial = this.options.workspace();
    this.update({
      inputEpoch: this.state.inputEpoch + 1,
      id: undefined,
      revision: undefined,
      exportNameSource: undefined,
      name: '새 프로젝트',
      images: 0,
      remainingBytes: PROJECT_LIMITS.totalPNGBytes,
      imageRecords: [],
      trashedImages: [],
      showTrash: false,
      panel: keepPanel,
      error: undefined,
      baseline: JSON.stringify({
        name: '새 프로젝트',
        selectedSceneId: initial.selectedSceneId,
        scenes: snapshotWorkspaceScenes(initial),
      }),
      message: tx('새 입력입니다. 저장 버튼을 눌러 보관하세요.'),
    });
  }

  async newProject() {
    return this.guard(tx('새 입력 시작'), async () => {
      this.resetInput();
    });
  }

  async trashProject(id: string) {
    return this.trashProjects([id]);
  }

  async trashProjects(ids: string[]) {
    const current = this.state.id;
    const targets = [...new Set(ids)];
    const includesCurrent = current && targets.includes(current);
    // Resolve dirty input before moving anything. Leave the editor intact if an earlier move fails.
    const ordered = includesCurrent
      ? [...targets.filter((id) => id !== current), current]
      : targets;
    const move = async () => {
      await this.changeProjects(ordered, 'trash');
    };
    if (includesCurrent) return this.guard(tx('프로젝트 휴지통 이동'), move);
    return move();
  }

  async changeTrashedProjects(ids: string[], action: 'restore' | 'purge') {
    return this.changeProjects([...new Set(ids)], action);
  }

  private async changeProjects(ids: string[], action: 'trash' | 'restore' | 'purge') {
    const fromTrash = action !== 'trash';
    const label = { trash: tx('휴지통 이동'), restore: tx('복원'), purge: tx('영구 삭제') }[action];
    return this.execute(label + tx(' 중'), async () => {
      if (!ids.length || this.state.showTrash !== fromTrash)
        throw new ProjectError('PROJECT_INPUT');
      const client = this.client();
      const listed = new Map(this.state.projects.map((p) => [p.id, p]));
      this.update({ batchNotice: undefined });
      let completed = 0;
      let operationError: ProjectError | undefined;
      try {
        for (const id of ids) {
          this.update({ operation: tx('{0} 중 · {1} / {2}', label, completed + 1, ids.length) });
          if (action === 'trash') {
            const current = this.state.id === id;
            const entry = current ? { id, name: this.state.name } : listed.get(id) ?? { id };
            unwrap(await client.trashProject(id));
            if (current) this.resetInput(ids.length > 1);
            this.update({
              lastTrashedProject: ids.length === 1 ? entry : undefined,
              target: '', history: [],
            });
          } else {
            if (action === 'restore') unwrap(await client.restoreProject(id));
            else unwrap(await client.purgeProject(id, true));
            if (this.state.lastTrashedProject?.id === id)
              this.update({ lastTrashedProject: undefined });
          }
          completed++;
        }
      } catch (error) {
        operationError = error instanceof ProjectError ? error : new ProjectError('PROJECT_IO');
      }

      // A filesystem operation can report an error after renaming. Reconcile against disk.
      let projects: ProjectListing[];
      try {
        projects = unwrap(await (fromTrash ? client.listTrash() : client.list()));
      } catch (error) {
        this.update({
          projects: [],
          batchNotice: tx('{0} {1}개 성공 확인 · 목록을 새로 고쳐 나머지 상태를 확인하세요.', label, completed),
        });
        throw operationError ?? error;
      }
      const remaining = new Set(projects.map((p) => p.id));
      const left = ids.filter((id) => remaining.has(id)).length;
      this.update({
        projects,
        batchNotice: ids.length === 1 && !left
          ? undefined
          : tx('{0} · 처리 {1}개 · 남은 대상 {2}개', label, ids.length - left, left) +
            (action === 'trash' && left < ids.length ? tx(' · 휴지통 탭에서 복원할 수 있습니다.') : ''),
      });
      const last = this.state.lastTrashedProject;
      if (fromTrash && last && !projects.some((p) => p.id === last.id && !p.deleting))
        this.update({ lastTrashedProject: undefined });
      if (operationError) throw operationError;
    });
  }

  async restoreProject(id: string, open = false) {
    const restore = async () => {
      await this.execute(tx('프로젝트 복원 중'), async () => {
        unwrap(await this.client().restoreProject(id));
        if (this.state.lastTrashedProject?.id === id)
          this.update({ lastTrashedProject: undefined });
        if (open) await this.replace(unwrap(await this.client().open(id)));
        else
          this.update({
            projects: unwrap(
              await (this.state.showTrash
                ? this.client().listTrash()
                : this.client().list()),
            ),
          });
      });
    };
    if (open) return this.guard(tx('복원한 프로젝트 열기'), restore);
    return restore();
  }

  async open(id: string) {
    return this.guard(tx('다른 프로젝트 열기'), async () => {
      await this.execute(tx('프로젝트 읽는 중'), async () =>
        this.replace(unwrap(await this.client().open(id))),
      );
    });
  }

  async recover(id: string, revision: string) {
    return this.guard(tx('이력에서 새 복사본 복구'), async () => {
      await this.execute(tx('복구 중'), async () =>
        this.replace(unwrap(await this.client().recover(id, revision))),
      );
    });
  }

  async confirm(choice: 'save' | 'discard' | 'cancel') {
    const next = this.continuation;
    const cancel = this.cancelled;
    if (!next) return;
    if (choice === 'save' && (!(await this.save()) || this.dirty())) return;
    this.continuation = undefined;
    this.cancelled = undefined;
    this.update({ confirm: undefined });
    if (choice === 'cancel') {
      cancel?.();
      return;
    }
    await next();
  }

  async prepareLeave(): Promise<boolean> {
    return new Promise((resolve) => {
      this.guard(
        tx('앱 닫기 / 재시작'),
        async () => {
          resolve(!this.options.busy() && !this.state.operation);
        },
        () => resolve(false),
      );
    });
  }
}
