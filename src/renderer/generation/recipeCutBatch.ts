import { tx } from '../../interfaceLanguage';
import type { PromptPreset } from '../../promptLibrary';
import { multiPieceLines } from '../../workspacePromptPieces';
import { PROJECT_LIMITS } from '../../workspaceProject';
import { REFERENCE_ANLAS, sceneReferences } from '../../workspaceReference';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import {
  appendSuggestedCuts,
  previewRecipe,
  recipeJobs,
  recipeHasPlaceholder,
} from './sceneRecipe';
import type { SceneRecipe } from './sceneRecipe';

export interface CardCut {
  name: string;
  emotion: string;
}

// Tabs delimit an optional spreadsheet column. Keep commas, | and :: in tags.
export function extraCuts(text: string, pasted: boolean): CardCut[] {
  const lines = multiPieceLines(text).candidates;
  return lines.map((line, index) => {
    const tab = pasted ? line.indexOf('\t') : -1;
    const name =
      tab < 0
        ? `연출 ${String(index + 1).padStart(2, '0')}`
        : line.slice(0, tab).trim();
    const emotion = line.slice(tab + 1).trim();
    if (!name || name.length > 120 || !emotion || emotion.length > 4096) {
      throw Error(
        tx('연출 {0}의 이름(1~120자)과 태그(1~4096자)를 확인하세요.', index + 1),
      );
    }
    return { name, emotion };
  });
}

export function addCardCuts(
  recipe: SceneRecipe,
  cuts: CardCut[],
  useActor: boolean,
) {
  return appendSuggestedCuts(
    recipe,
    cuts.map(({ name, emotion }) =>
      useActor
        ? { name, emotion, setting: '' }
        : { name, emotion: '', setting: emotion },
    ),
    useActor,
  );
}

export function availableCutSlots(recipe: SceneRecipe) {
  return recipeHasPlaceholder(recipe.situations)
    ? 60
    : 60 - recipe.situations.length;
}

export function reviewCardCuts(
  recipe: SceneRecipe,
  cuts: CardCut[],
  useActor: boolean,
  base: WorkspaceScene,
  presets: PromptPreset[],
  sources: WorkspaceScene[],
) {
  const slots = availableCutSlots(recipe);
  if (cuts.length > slots) {
    throw Error(
      tx('새 컷 {0}개를 선택했습니다. 이 조합에는 {1}개까지 더 넣을 수 있습니다(최대 60개).', cuts.length, slots),
    );
  }
  const next = addCardCuts(recipe, cuts, useActor);
  const count = recipeJobs(next).length;
  if (count > 60)
    throw Error(
      tx('인물별로 합계 {0}장입니다. 한 번에 60장까지 검토할 수 있습니다.', count),
    );
  const { scenes, added } = previewRecipe(next, base, presets, sources);
  const remaining = PROJECT_LIMITS.scenes - sources.length;
  const cost = scenes.reduce(
    (n, s) => n + sceneReferences(s.draft).length * REFERENCE_ANLAS,
    0,
  );
  return { next, scenes, added, remaining, cost };
}
