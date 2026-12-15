import { tx } from '../../interfaceLanguage';
import { characterLimit } from '../../workspaceCatalog';
import { validAssetId } from '../../gameAssetExport';
import type { PromptPreset } from '../../promptLibrary';
import type { SuggestedCut } from '../../recipeAssistant';
import type { WorkspaceDraft, WorkspaceScene } from '../preview/workspaceDraft';
import { sceneReferences, setSceneReferences } from '../../workspaceReference';
import type { WorkspaceReference } from '../../workspaceReference';

export interface SceneRecipe {
  name: string;
  styleId: string;
  characterIds: string[];
  cutActorId?: string;
  referenceByCharacter?: Record<string, string>;
  situations: {
    name: string;
    setting: string;
    emotion: string;
    characterId?: string;
    assetCharacterId?: string;
    cutMode?: 'append' | 'replace';
    img2imgStrength?: string;
    included?: boolean;
  }[];
}

export const blankRecipe = (): SceneRecipe => ({
  name: '',
  styleId: '',
  characterIds: [],
  situations: [{ name: '', setting: '', emotion: '' }],
});

export function recipeHasPlaceholder(rows: SceneRecipe['situations']) {
  const [row] = rows;
  return (
    rows.length === 1 &&
    !row.cutMode &&
    !row.name &&
    !row.setting &&
    !row.emotion &&
    !row.characterId &&
    row.included !== false
  );
}

export function appendSuggestedCuts(
  recipe: SceneRecipe,
  cuts: SuggestedCut[],
  useCharacter: boolean,
): SceneRecipe {
  const existing = recipeHasPlaceholder(recipe.situations)
    ? []
    : recipe.situations;
  if (!cuts.length || existing.length + cuts.length > 60)
    throw Error(tx('조합의 컷은 최대 60개입니다.'));
  return {
    ...recipe,
    situations: [
      ...existing,
      ...cuts.map((cut) => ({
        ...cut,
        ...(useCharacter && cut.emotion ? { cutMode: 'append' as const } : {}),
      })),
    ],
  };
}

// The index belongs to the editor's captured list. A reply cannot rename or
// reorder rows, or replace local character, inclusion and I2I settings.
export function reviseCut<T extends SuggestedCut>(rows: T[], index: number, next: SuggestedCut): T[] {
  if (!Number.isInteger(index) || !rows[index]) throw Error(tx('프로젝트가 변경되었습니다.'));
  return rows.map((row, i) => i === index
    ? { ...row, setting: next.setting, emotion: next.emotion }
    : row);
}

export function validCutStrength(value: string) {
  return (
    typeof value === 'string' &&
    (value === '' ||
      (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number(value) <= 1))
  );
}

// A cut follows a blank line. A single-paragraph identity has no replaceable suffix.
export function cutParagraphStart(prompt: string) {
  const breaks = [...prompt.trimEnd().matchAll(/\r?\n(?:[ \t]*\r?\n)+/g)];
  const last = breaks.at(-1);
  return last && prompt.slice(0, last.index).trim()
    ? last.index! + last[0].length
    : undefined;
}

export function resolveCutActor(
  actors: WorkspaceDraft['characters'],
  targetId?: string,
) {
  if (targetId) return actors.find((c) => c.id === targetId);
  return actors.length === 1 ? actors[0] : undefined;
}

export function validRecipe(r: SceneRecipe) {
  const text = (s: unknown, max: number) =>
    typeof s === 'string' && s.length <= max;
  return (
    r &&
    text(r.name, 120) &&
    text(r.styleId, 128) &&
    (r.cutActorId === undefined || text(r.cutActorId, 128)) &&
    Array.isArray(r.characterIds) &&
    r.characterIds.length <= 60 &&
    r.characterIds.every((id) => text(id, 128)) &&
    new Set(r.characterIds).size === r.characterIds.length &&
    (!r.referenceByCharacter ||
      (typeof r.referenceByCharacter === 'object' &&
        !Array.isArray(r.referenceByCharacter) &&
        Object.entries(r.referenceByCharacter).every(
          ([id, ref]) => r.characterIds.includes(id) && text(ref, 256),
        ))) &&
    Array.isArray(r.situations) &&
    r.situations.length > 0 &&
    r.situations.length <= 60 &&
    r.situations.every(
      (s) =>
        s &&
        text(s.name, 120) &&
        text(s.setting, 4096) &&
        text(s.emotion, 4096) &&
        (s.assetCharacterId === undefined || (!!s.characterId && validAssetId(s.assetCharacterId))) &&
        (s.included === undefined || typeof s.included === 'boolean') &&
        (s.cutMode === undefined ||
          s.cutMode === 'append' ||
          s.cutMode === 'replace') &&
        (s.img2imgStrength === undefined ||
          (!!s.cutMode && validCutStrength(s.img2imgStrength))) &&
        (!s.characterId || r.characterIds.includes(s.characterId)),
    )
  );
}

export interface RecipeScope {
  characterId?: string;
  cutIndex?: number;
}

export function recipeJobs(recipe: SceneRecipe, scope?: RecipeScope) {
  const ids = recipe.characterIds.length ? recipe.characterIds : [''];
  return ids.filter(id => !scope?.characterId || id === scope.characterId).flatMap((characterId) =>
    recipe.situations.flatMap((row, index) =>
      row.included === false ||
      (scope?.cutIndex !== undefined && index !== scope.cutIndex) ||
      (row.characterId && row.characterId !== characterId)
        ? []
        : [{ characterId, row, index }],
    ),
  );
}

export type RecipeReferenceChoice = {
  sceneLabel: string;
  cardNumber: number;
  card: WorkspaceReference;
};

export function sceneOptionLabels(scenes: WorkspaceScene[]) {
  const names = scenes.map(({ name }) => name.trim() || tx('이름 없는 씬'));
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const numbered = (name: string, index: number) => `${name} (씬 ${index + 1})`;
  const labels = names.map((name, index) =>
    counts.get(name) === 1 ? name : numbered(name, index),
  );
  // A literal scene name can match another scene's generated label.
  if (new Set(labels).size < labels.length)
    return names.map(numbered);
  return labels;
}

export function recipeReferenceChoices(scenes: WorkspaceScene[]) {
  const choices = new Map<string, RecipeReferenceChoice>();
  const labels = sceneOptionLabels(scenes);
  scenes.forEach((s, sceneIndex) =>
    sceneReferences(s.draft).forEach((card, index) => {
      choices.set(`${s.id}/${card.id}`, {
        sceneLabel: labels[sceneIndex],
        cardNumber: index + 1,
        card,
      });
    }),
  );
  return choices;
}

// A character override replaces the first card. The other cards keep their order.
export function recipeReferences(
  current: WorkspaceReference[],
  choice: string | undefined,
  choices: ReturnType<typeof recipeReferenceChoices>,
) {
  if (!choice) return current;
  if (choice === 'none') return [];
  const card = (
    choices.get(choice) ??
    [...choices.values()].find(({ card: candidate }) => candidate.id === choice)
  )?.card;
  return card && [card, ...current.slice(1).filter((r) => r.id !== card.id)];
}

export function matchRecipeScenes(
  existing: WorkspaceScene[],
  candidates: WorkspaceScene[],
) {
  const key = (s: WorkspaceScene) => JSON.stringify([s.name, s.draft, s.naming]);
  const available = new Map<string, string[]>();
  for (const scene of existing) {
    const signature = key(scene);
    const ids = available.get(signature);
    if (ids) ids.push(scene.id);
    else available.set(signature, [scene.id]);
  }
  const additions: WorkspaceScene[] = [];
  const ids = candidates.map((candidate) => {
    const reusable = available.get(key(candidate))?.shift();
    if (reusable !== undefined) return reusable;
    additions.push(candidate);
    return candidate.id;
  });
  return { ids, additions };
}

export function buildRecipeScenes(
  recipe: SceneRecipe,
  base: WorkspaceScene,
  presets: PromptPreset[],
  remaining: number,
  uuid: () => string,
  sources: WorkspaceScene[] = [],
  scope?: RecipeScope,
): WorkspaceScene[] {
  if (!validRecipe(recipe)) throw Error(tx('조합 입력을 확인하세요.'));
  const jobs = recipeJobs(recipe, scope);
  if (jobs.length > remaining)
    throw Error(tx('프로젝트의 남은 씬 수를 초과합니다.'));
  const preset = (id: string, kind: PromptPreset['kind']) => {
    const found = presets.find(
      (p) => !p.deleted && p.kind === kind && p.id === id,
    );
    if (!found)
      throw Error(tx('조합에 저장한 프리셋을 찾을 수 없습니다. 다시 선택하세요.'));
    return found;
  };
  const style = recipe.styleId ? preset(recipe.styleId, 'main') : undefined;
  if (recipe.characterIds.length && !characterLimit(base.draft))
    throw Error(tx('캐릭터를 지원하는 모델을 선택하세요.'));
  const join = (...parts: string[]) => parts.filter((p) => p.trim()).join(', ');
  const choices = recipeReferenceChoices(sources);
  return jobs.map(({ characterId, row, index }) => {
    const character = characterId
      ? preset(characterId, 'character')
      : undefined;
    const draft: WorkspaceDraft = structuredClone(base.draft);
    const ref = recipe.referenceByCharacter?.[characterId];
    if (ref) {
      const cards = recipeReferences(sceneReferences(draft), ref, choices);
      if (!cards)
        throw Error(
          tx('조합에 선택한 참조를 이 프로젝트에서 찾을 수 없습니다. 다시 선택하세요.'),
        );
      setSceneReferences(draft, structuredClone(cards));
    }
    if (style) {
      draft.prompt = style.prompt;
      draft.negativePrompt = style.negativePrompt;
      if (draft.family === 'v5') {
        draft.qualityTags = style.qualityTags ?? 'none';
        draft.ucPreset = style.ucPreset ?? 'none';
      }
    }
    draft.prompt = join(draft.prompt, row.setting);
    if (character)
      draft.characters = [
        {
          id: character.id,
          enabled: true,
          prompt: character.prompt,
          negativePrompt: character.negativePrompt,
          cell: { row: 2, column: 2 },
        },
      ];
    if (row.cutMode) {
      const actors = draft.characters.filter(
        (c) => c.enabled && c.prompt.trim(),
      );
      const actor = resolveCutActor(actors, character?.id ?? recipe.cutActorId);
      if (!characterLimit(draft) || !actor)
        throw Error(tx('컷을 적용할 활성 캐릭터 카드를 선택하세요.'));
      if (!row.emotion.trim()) throw Error(tx('예약할 컷의 문단을 입력하세요.'));
      if (row.cutMode === 'replace') {
        const start = cutParagraphStart(actor.prompt);
        if (start === undefined)
          throw Error(
            tx('고정할 문단과 교체할 마지막 문단 사이에 빈 줄이 필요합니다. 문단 추가도 선택할 수 있습니다.'),
          );
        actor.prompt = actor.prompt.slice(0, start) + row.emotion.trim();
      } else {
        const separator = actor.prompt.includes('\r\n') ? '\r\n\r\n' : '\n\n';
        actor.prompt = actor.prompt.trimEnd() + separator + row.emotion.trim();
      }
      if (row.img2imgStrength) {
        if (!draft.img2img)
          throw Error(
            tx('컷의 I2I 강도를 적용하려면 현재 씬에 변형 원본을 추가하세요.'),
          );
        draft.img2img.strength = Number(row.img2imgStrength);
      }
    } else {
      const actor = draft.characters.find((c) => c.enabled && c.prompt.trim());
      if (actor) actor.prompt = join(actor.prompt, row.emotion);
      else draft.prompt = join(draft.prompt, row.emotion);
    }
    const name = [
      recipe.name || base.name,
      row.assetCharacterId ?? character?.name,
      row.name || String(index + 1),
    ]
      .filter(Boolean)
      .join(' · ');
    if (name.length > 120)
      throw Error(tx('조합 이름이 너무 깁니다. 묶음이나 상황 이름을 줄여주세요.'));
    const naming = { recipe: recipe.name || base.name, preset: character?.name || style?.name || base.naming?.preset || '',
      situation: row.name || String(index + 1), number: index + 1 };
    return { id: uuid(), name, draft, naming };
  });
}

export function previewRecipe(
  recipe: SceneRecipe,
  base: WorkspaceScene,
  presets: PromptPreset[],
  sources: WorkspaceScene[],
  scope?: RecipeScope,
) {
  const scenes = buildRecipeScenes(
    recipe,
    base,
    presets,
    60,
    () => '',
    sources,
    scope,
  );
  const added = matchRecipeScenes(sources, scenes).additions.length;
  return { scenes, added };
}
