import { tx } from '../../interfaceLanguage';
import { generationPrompts } from '../../workspaceGenerationSettings';
import {
  expandGenerationDraft,
  fieldLabel,
  unexpanded,
} from '../../workspacePromptPieces';
import { hasActiveCharacterPrompt } from '../../workspaceCharacterInput';
import { PROJECT_LIMITS, MIN_GENERATION_BYTES } from '../../workspaceProject';
import { sceneReferences, REFERENCE_ANLAS } from '../../workspaceReference';
import { queueScenes, scheduleShots } from '../../workspaceShotSchedule';
import type { WildcardSweep } from '../../workspaceGeneration';
import type { ProjectView } from '../projects/projectController';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import { matchRecipeScenes, sceneOptionLabels } from './sceneRecipe';

export type ShotSelection =
  { ids: string[]; sweep?: WildcardSweep } | { recipe: WorkspaceScene[] };
export type OpenShotPreview = (
  selection: ShotSelection,
  repeats: number,
  review: () => void,
) => void;

type Shot = ReturnType<typeof scheduleShots>[number];
type Origin = { field: string; path: string[]; value: string };

export function shotText(shot: Shot, trace = false) {
  const { draft } = shot.scene;
  const origins: Origin[] = [];
  let problem = '';
  let truncated = false;
  try {
    if (
      draft.seedMode === 'fixed' &&
      (!/^\d+$/.test(draft.seed) || Number(draft.seed) > 0xffffffff)
    )
      return { problem: tx('현재 씬의 고정 시드를 확인하세요.') };
    const expanded = expandGenerationDraft(draft, shot.seed, {
      candidate: shot.candidate,
      missing(field, key) {
        problem = tx(
          '{0}에서 조각 <{1}>을 찾을 수 없습니다.',
          fieldLabel(field),
          key,
        );
      },
      resolved: trace
        ? (field, path, value) => {
            if (origins.length < 128)
              origins.push({ field: fieldLabel(field), path, value });
            else truncated = true;
          }
        : undefined,
    });
    const { prompt, negative } = generationPrompts(expanded);
    const fields = [
      { label: tx('씬 전체 프롬프트'), text: prompt, source: draft.prompt },
      {
        label: tx('씬 전체 UC (부정 프롬프트)'),
        text: negative,
        source: draft.negativePrompt,
      },
    ];
    expanded.characters.forEach((card, index) => {
      if (!hasActiveCharacterPrompt(card)) return;
      const raw = draft.characters[index];
      fields.push(
        {
          label: tx('캐릭터 {0} 기본', index + 1),
          text: card.prompt,
          source: raw.prompt,
        },
        {
          label: tx('캐릭터 {0} 부정', index + 1),
          text: card.negativePrompt,
          source: raw.negativePrompt,
        },
      );
    });
    if (fields.some((f) => unexpanded(f.text)))
      throw Error('UNSUPPORTED_DRAFT');
    return { fields, origins, truncated, problem };
  } catch {
    return {
      problem:
        problem || tx('현재 씬의 와일드카드 이름과 선택지 문법을 확인하세요.'),
    };
  }
}

export function previewShots(
  project: WorkspaceScene[],
  selection: ShotSelection,
  repeats: number,
  storage: Pick<ProjectView, 'images' | 'trashedImages' | 'remainingBytes'>,
) {
  // New recipe cuts have no ID. Only reuse matches in project order, then append new cuts.
  const { ids, additions } =
    'recipe' in selection
      ? matchRecipeScenes(project, selection.recipe)
      : { ids: selection.ids, additions: [] };
  const all = [...project, ...additions];
  const labels = sceneOptionLabels(all);
  const selected = [...queueScenes(project, ids), ...additions];
  if (
    !selected.length ||
    selected.length !== ids.length ||
    !Number.isInteger(repeats) ||
    repeats < 1 ||
    repeats * selected.length > 60
  )
    throw Error(tx('한 번에 60장까지 예약할 수 있습니다. 후보 수를 줄이세요.'));
  const sweep = 'ids' in selection ? selection.sweep : undefined;
  const ordered = structuredClone(selected);
  const sceneLabels = new Map(
    ordered.map((scene, i) => [scene, labels[all.indexOf(selected[i])]]),
  );
  let example = 0;
  const schedule = scheduleShots(ordered, repeats, () => ++example, sweep);
  const items = schedule.map((shot) => ({
    ...shot,
    label: sceneLabels.get(shot.scene)!,
    references: sceneReferences(shot.scene.draft).length,
    problem: shotText(shot).problem,
  }));
  const references = items.reduce((n, item) => n + item.references, 0);
  const slots =
    PROJECT_LIMITS.results - storage.images - storage.trashedImages.length;
  const limited =
    items.length > slots ||
    storage.remainingBytes < MIN_GENERATION_BYTES ||
    all.length > PROJECT_LIMITS.scenes;
  return {
    items,
    repeats,
    scenes: ordered.length,
    added: additions.length,
    references,
    extra: references * REFERENCE_ANLAS,
    slots,
    freeMiB: Math.floor(storage.remainingBytes / 1048576),
    limited,
    fixed:
      !sweep &&
      repeats > 1 &&
      ordered.some((s) => s.draft.seedMode === 'fixed'),
    random: items.some((item) => item.random),
  };
}
