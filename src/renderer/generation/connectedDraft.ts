import { PROJECT_LIMITS } from '../../workspaceProject';
import { createWorkspaceState, selectWorkspaceScene } from '../preview/workspaceDraft';
import type { WorkspaceDraft, WorkspaceState } from '../preview/workspaceDraft';

function blankDraft(family: 'v4.5' | 'v5'): WorkspaceDraft {
  return {
    family,
    prompt: '',
    negativePrompt: '',
    characters: [],
    placement: 'auto',
    resolution: family === 'v5' ? 'portrait' : 'square',
    seedMode: 'random',
    seed: '0',
    steps: family === 'v5' ? '23' : '28',
    guidance: family === 'v5' ? '7' : '5',
    ...(family === 'v5' ? { qualityTags: 'standard', ucPreset: 'heavy' } : {}),
  };
}

export function createConnectedWorkspaceState(family: 'v4.5' | 'v5' = 'v5') {
  const state = createWorkspaceState();
  state.scenes = state.scenes.map((scene) => ({
    ...scene,
    draft: {
      ...blankDraft(family),
      prompt: scene.draft.prompt,
      negativePrompt: scene.draft.negativePrompt,
    },
  }));
  state.draft = structuredClone(state.scenes[0].draft);
  state.selectedCharacter = '';
  return state;
}

export function createEmptyWorkspace(): WorkspaceState {
  const scene = { id: 'scene-1', name: '씬 1', draft: blankDraft('v5') };
  return {
    scenes: [scene],
    selectedSceneId: scene.id,
    draft: structuredClone(scene.draft),
    selectedCharacter: '',
    results: [],
    selectedResult: 0,
    scenario: 'success',
  };
}

export function appendWorkspaceScene(
  state: WorkspaceState,
  kind: 'blank' | 'copy',
  id: string,
): WorkspaceState {
  if (state.scenes.length >= PROJECT_LIMITS.scenes) return state;
  const current = state.scenes.find((scene) => scene.id === state.selectedSceneId);
  if (!current) return state;
  const names = new Set(state.scenes.map((scene) => scene.name));
  let number = 1;
  let name: string;
  do {
    if (kind === 'blank') {
      name = `씬 ${number}`;
    } else {
      const suffix = number === 1 ? ' · 복사본' : ` · 복사본 ${number}`;
      const stem = current.name.slice(0, PROJECT_LIMITS.sceneNameLength - suffix.length);
      name = stem.replace(/[\uD800-\uDBFF]$/, '') + suffix;
    }
    number++;
  } while (names.has(name));
  const draft = kind === 'copy' ? structuredClone(state.draft) : blankDraft('v5');
  return selectWorkspaceScene(
    { ...state, scenes: [...state.scenes, { id, name, draft }] },
    id,
  );
}
