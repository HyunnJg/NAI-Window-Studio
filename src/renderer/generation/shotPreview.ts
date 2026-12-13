import { tx } from '../../interfaceLanguage';
import {
  shotInput,
  validShotSeed,
  ShotInputError,
} from '../../workspaceShotInput';
import { expandGenerationDraft, fieldLabel } from '../../workspacePromptPieces';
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
  let expanded;
  try {
    if (!validShotSeed(draft))
      return { problem: tx('현재 씬의 고정 시드를 확인하세요.') };
    expanded = expandGenerationDraft(draft, shot.seed, {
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
    const { prompt, negative } = shotInput(expanded);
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
    return { fields, origins, truncated, problem };
  } catch (error) {
    if (problem) return { problem };
    if (error instanceof ShotInputError) {
      switch (error.field) {
        case 'reference':
          return {
            problem: tx(
              '선택한 모델과 참조 카드 수를 확인하세요. V5 Full과 Curated에서만 참조를 사용할 수 있습니다.',
            ),
          };
        case 'variation':
          return {
            problem: tx('이미지 변형은 V5에서 원본과 같은 크기로 설정하세요.'),
          };
        case 'characters':
          return {
            problem: tx('선택한 모델의 캐릭터 수와 자동 배치를 확인하세요.'),
          };
        case 'settings':
          return {
            problem: tx(
              '스텝은 1~50 사이의 정수, 가이던스는 0 초과 10 이하로 설정하세요.',
            ),
          };
        case 'inpaint':
          return {
            problem: tx(
              '부분 수정에는 V3 Anime과 같은 크기의 원본·마스크가 필요합니다.',
            ),
          };
        case 'syntax':
          break;
      }
    } else if (expanded)
      return { problem: tx('모델과 이미지 입력 설정을 확인하세요.') };
    return {
      problem: tx('현재 씬의 와일드카드 이름과 선택지 문법을 확인하세요.'),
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
