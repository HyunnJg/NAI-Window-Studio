import { LIBRARY_LIMITS, validatePreset } from './promptLibrary';
import type { PromptPreset } from './promptLibrary';
import {
  recipeReferenceChoices,
  validRecipe,
} from './renderer/generation/sceneRecipe';
import type { SceneRecipe } from './renderer/generation/sceneRecipe';
import { ProjectError, projectCheck } from './workspaceProject';
import type { WorkspaceProject } from './workspaceProject';

export type BackupResources = {
  recipes: SceneRecipe[];
  presets: PromptPreset[];
};
export const BACKUP_RESOURCE_BYTES = 8 * 1024 * 1024;

function object(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

function fields(
  value: unknown,
  allowed: string[],
): value is Record<string, unknown> {
  return (
    object(value) && Object.keys(value).every((key) => allowed.includes(key))
  );
}

function backupRecipe(value: unknown): asserts value is SceneRecipe {
  projectCheck(
    fields(value, [
      'name',
      'styleId',
      'characterIds',
      'cutActorId',
      'referenceByCharacter',
      'situations',
    ]),
  );
  projectCheck(typeof value.name === 'string' && value.name.trim());
  projectCheck(
    value.referenceByCharacter === undefined ||
      object(value.referenceByCharacter),
  );
  projectCheck(
    Array.isArray(value.characterIds) &&
      value.characterIds.length <= 60 &&
      Object.keys(value.characterIds).length === value.characterIds.length &&
      Array.from(value.characterIds).every(
        (id) => typeof id === 'string' && id.length > 0,
      ),
  );
  projectCheck(
    Array.isArray(value.situations) &&
      value.situations.length <= 60 &&
      Object.keys(value.situations).length === value.situations.length &&
      Array.from(value.situations).every(
        (row) =>
          fields(row, [
            'name',
            'setting',
            'emotion',
            'characterId',
            'assetCharacterId',
            'cutMode',
            'img2imgStrength',
            'included',
          ]) &&
          (row.characterId === undefined ||
            typeof row.characterId === 'string') &&
          (row.img2imgStrength === undefined ||
            (typeof row.img2imgStrength === 'string' &&
              row.img2imgStrength.length <= 16)),
      ),
  );
  projectCheck(validRecipe(value as unknown as SceneRecipe));
}

function checkResources(
  value: unknown,
  project: WorkspaceProject,
  exporting: boolean,
): BackupResources {
  projectCheck(
    fields(value, ['recipes', 'presets']) &&
      Array.isArray(value.recipes) &&
      Array.isArray(value.presets),
  );
  projectCheck(value.presets.length <= LIBRARY_LIMITS.entries, 'PROJECT_LIMIT');
  const recipes: SceneRecipe[] = [];
  const presets: PromptPreset[] = [];
  const choices = recipeReferenceChoices(project.scenes);
  const referenceIds = new Set(
    [...choices.values()].map(({ card }) => card.id),
  );
  const names = new Set<string>();
  const needed = new Map<string, PromptPreset['kind']>();
  const requirePreset = (id: string, kind: PromptPreset['kind']) => {
    projectCheck(!needed.has(id) || needed.get(id) === kind);
    needed.set(id, kind);
  };
  const encoder = new TextEncoder();
  let bytes = JSON.stringify({ recipes: [], presets: [] }).length;
  const count = (item: SceneRecipe | PromptPreset, index: number) => {
    bytes += encoder.encode(JSON.stringify(item)).length + (index ? 1 : 0);
    projectCheck(bytes <= BACKUP_RESOURCE_BYTES, 'PROJECT_LIMIT');
  };
  for (let index = 0; index < value.recipes.length; index += 1) {
    const item = value.recipes[index];
    backupRecipe(item);
    count(item, recipes.length);
    projectCheck(!names.has(item.name));
    names.add(item.name);
    if (item.styleId) requirePreset(item.styleId, 'main');
    item.characterIds.forEach((id) => requirePreset(id, 'character'));
    Object.values(item.referenceByCharacter ?? {}).forEach((ref) =>
      projectCheck(
        !ref || ref === 'none' || choices.has(ref) || referenceIds.has(ref),
      ),
    );
    recipes.push(structuredClone(item));
  }
  const included = new Set<string>();
  Array.from(value.presets).forEach((item) => {
    if (exporting && !needed.has(item?.id)) return;
    let preset: PromptPreset;
    try {
      preset = validatePreset(item, true) as PromptPreset;
    } catch {
      throw new ProjectError('PROJECT_INPUT');
    }
    projectCheck(
      !preset.deleted &&
        needed.get(preset.id) === preset.kind &&
        !included.has(preset.id),
    );
    count(preset, presets.length);
    included.add(preset.id);
    presets.push(preset);
  });
  projectCheck(included.size === needed.size);
  return { recipes, presets };
}

export function validateBackupResources(
  value: unknown,
  project: WorkspaceProject,
): BackupResources {
  return checkResources(value, project, false);
}

export function buildBackupResources(
  recipes: SceneRecipe[],
  presets: PromptPreset[],
  project: WorkspaceProject,
): BackupResources {
  return checkResources({ recipes, presets }, project, true);
}
