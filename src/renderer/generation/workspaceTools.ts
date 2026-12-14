import { tx } from '../../interfaceLanguage';
import type { CutRequest, CutResult } from '../../recipeAssistant';
import { sceneReferences } from '../../workspaceReference';
import type { ReviewSource } from '../../vibeReview';
import type { GenerationQueuePlan, GenerationQueueState } from '../../workspaceGeneration';
import type { ProjectClient, ProjectContent } from '../../workspaceProject';
import type { ProjectView } from '../projects/projectController';
import type { WorkspaceState } from '../preview/workspaceDraft';

export interface WorkspaceToolPort {
  enabled: boolean;
  view: Pick<ProjectView, 'id' | 'revision' | 'inputEpoch' | 'imageRecords' | 'baseline'>;
  state: Pick<WorkspaceState, 'scenes' | 'selectedSceneId' | 'draft'>;
  dirty: () => boolean;
  picks: ProjectClient['resultPicks'];
  queue?: GenerationQueueState;
  plan?: GenerationQueuePlan;
  canPrepare: boolean;
  canStart: boolean;
  canStop: boolean;
  canSuggest: boolean;
  prepare: (ids: string[], count: number) => Promise<GenerationQueuePlan | undefined>;
  start: () => void;
  stop: (ticket: string) => Promise<boolean>;
  suggest: (request: CutRequest, id: string) => Promise<CutResult>;
}

type Command = { name: string; args: Record<string, unknown>; session: string };

function sameInput(a: WorkspaceToolPort, b: WorkspaceToolPort) {
  return a.view.id === b.view.id && a.view.inputEpoch === b.view.inputEpoch &&
    a.view.revision === b.view.revision && a.state.selectedSceneId === b.state.selectedSceneId &&
    a.state.scenes === b.state.scenes && a.state.draft === b.state.draft;
}

// The app chooses the entry point. No provider or MCP arguments can grant another route.
export function createWorkspaceTools(read: () => WorkspaceToolPort) {
  let review: {
    session: string; projectId: string; epoch: number; revision?: string;
    queueId: string; ticket: string; started: boolean; stopping: boolean;
  } | undefined;
  // Never keep the old workspace or its callbacks alive just for a revision.
  const unsaved = new WeakMap<WorkspaceToolPort['state'], {
    projectId: string; epoch: number; saved?: string; token: string;
  }>();

  // A local edit doesn't change the on-disk revision until prepare() saves it.
  function revision(input: WorkspaceToolPort) {
    const { view, state } = input;
    if (!view.id || !input.dirty()) return view.revision;
    const prior = unsaved.get(state);
    if (prior && prior.projectId === view.id && prior.epoch === view.inputEpoch && prior.saved === view.revision) {
      return prior.token;
    }
    const token = crypto.randomUUID();
    unsaved.set(state, { projectId: view.id, epoch: view.inputEpoch, saved: view.revision, token });
    return token;
  }

  function status(input: WorkspaceToolPort) {
    return {
      projectId: input.view.id, revision: revision(input),
      selectedSceneId: input.state.selectedSceneId,
      scenes: input.state.scenes.map(({ id, name }) => ({ id, name })),
    };
  }

  // The local editor can inspect the current scope and propose cuts. The status
  // never travels in CutRequest, and the editor receives no queue capability.
  function vibe() {
    const input = read();
    const scope = input.enabled && input.canSuggest ? status(input) : undefined;
    const isCurrent = () => {
      const now = read();
      return !!scope && now.enabled && now.canSuggest && sameInput(input, now);
    };
    const changed = (): CutResult => ({ ok: false, message: tx('프로젝트가 변경되었습니다.') });
    return {
      status: scope,
      isCurrent,
      reviewImages() {
        if (!isCurrent()) throw Error(tx('프로젝트가 변경되었습니다.'));
        const { id, revision: saved, imageRecords } = input.view;
        const sources = imageRecords.map<ReviewSource>((image, i) => ({
          kind: 'result', id: image.id, number: i + 1, sha256: image.sha256,
        })).reverse();
        // referenceImage reads only the saved scene, even if the editor already shows a new card.
        const refs = sceneReferences(input.state.draft);
        const baseline: ProjectContent | undefined = refs.length && id && saved && input.view.baseline
          ? JSON.parse(input.view.baseline) : undefined;
        const scene = baseline?.scenes.find(s => s.id === input.state.selectedSceneId);
        const savedRefs = scene ? sceneReferences(scene.draft) : [];
        let unsavedReferences = false;
        for (const ref of refs) {
          if (!savedRefs.some(r => r.id === ref.id && r.uploadHash === ref.uploadHash && r.sourceHash === ref.sourceHash)) {
            unsavedReferences = true;
            continue;
          }
          sources.unshift({ kind: 'reference', id: ref.id, sceneId: input.state.selectedSceneId,
            number: sources.length + 1, sha256: ref.uploadHash });
        }
        return { projectId: id, revision: saved, sources, unsavedReferences };
      },
      async suggest(request: CutRequest, id: string) {
        if (!isCurrent()) return changed();
        const result = await input.suggest(request, id);
        return isCurrent() ? result : changed();
      },
    };
  }

  async function mcp({ name, args, session }: Command) {
    const input = read();
    const { view, queue, plan } = input;
    if (!session || !input.enabled) throw Error(tx('열린 프로젝트를 다시 확인하세요.'));
    if (name === 'workspace_status') {
      const scope = status(input);
      const picks = view.id ? await input.picks(view.id) : undefined;
      if (picks && !picks.ok) throw Error(tx('선별 목록을 읽지 못했습니다.'));
      const now = read();
      if (!now.enabled || !sameInput(input, now)) throw Error(tx('프로젝트가 변경되었습니다.'));
      const picked = new Set(picks?.ok ? picks.value : []);
      const visible = now.queue?.projectId === view.id ? now.queue : undefined;
      return {
        ...scope,
        picked: view.imageRecords.filter(i => picked.has(i.id)).map(({ id, sceneId }) => ({ id, sceneId })),
        queue: visible && {
          id: visible.id, running: visible.running, stopped: visible.stopped,
          items: visible.items.map(({ sceneId, status: progress, imageId }) => ({ sceneId, status: progress, imageId })),
        },
      };
    }
    if (!view.id || args?.projectId !== view.id) throw Error(tx('열린 프로젝트를 다시 확인하세요.'));
    if (name === 'prepare_shots') {
      if (!input.canPrepare || !args.revision || args.revision !== revision(input))
        throw Error(tx('현재 작업 또는 예약을 확인하고 다시 요청하세요.'));
      const { sceneIds: ids, repeats: count } = args;
      if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
          !ids.every(id => input.state.scenes.some(scene => scene.id === id)) ||
          typeof count !== 'number' || !Number.isInteger(count) || count < 1 || ids.length * count > 6)
        throw Error(tx('기존 씬과 반복 수를 확인하세요. 한 번에 최대 6장입니다.'));
      const prepared = await input.prepare(ids, count);
      if (!prepared) throw Error(tx('예약을 준비하지 못했습니다. 작업실 안내를 확인하세요.'));
      const now = read();
      if (!now.enabled || view.id !== now.view.id || view.inputEpoch !== now.view.inputEpoch || now.dirty()) {
        // Never use an unscoped cancel here. Another review may already own the workspace.
        if (!await input.stop(prepared.ticket).catch(() => false))
          throw Error(tx('중단 요청 결과를 작업실에서 확인하세요.'));
        throw Error(tx('프로젝트가 변경되었습니다.'));
      }
      review = { session, projectId: view.id, epoch: view.inputEpoch, revision: now.view.revision,
        queueId: prepared.queueId, ticket: prepared.ticket, started: false, stopping: false };
      return { projectId: view.id, queueId: prepared.queueId, total: prepared.total,
        intervalSeconds: prepared.intervalSeconds, items: prepared.items.map(({ sceneName, repeat }) => ({ sceneName, repeat })) };
    }
    if (!review || review.stopping || session !== review.session || view.id !== review.projectId || view.inputEpoch !== review.epoch ||
        args.queueId !== review.queueId || queue?.id !== review.queueId || queue.projectId !== view.id ||
        (plan && plan.ticket !== review.ticket))
      throw Error(tx('이 연결에서 준비한 예약을 확인하세요.'));
    if (name === 'start_shots' && input.canStart && !review.started && plan?.ticket === review.ticket &&
        review.revision === view.revision && !input.dirty()) {
      review.started = true;
      input.start();
      return { accepted: true, queueId: args.queueId };
    }
    // Saving the first PNG changes the revision. Stop the exact approval, even after a save.
    if (name === 'stop_shots' && input.canStop) {
      const target = review;
      target.stopping = true;
      try {
        if (!(await input.stop(target.ticket))) throw Error(tx('중단 요청 결과를 작업실에서 확인하세요.'));
        if (review === target) review = undefined;
        return { stopRequested: true, queueId: args.queueId };
      } finally {
        target.stopping = false;
      }
    }
    throw Error(tx('현재 예약 상태에서 실행할 수 없습니다.'));
  }
  return { mcp, vibe };
}

export type OpenVibeTools = ReturnType<typeof createWorkspaceTools>['vibe'];
