import { createWorkspaceState } from '../preview/workspaceDraft';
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
