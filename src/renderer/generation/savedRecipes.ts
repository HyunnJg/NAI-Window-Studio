import { ProjectError } from '../../workspaceProject';
import { validRecipe } from './sceneRecipe';
import type { SceneRecipe } from './sceneRecipe';

export const storageKey = 'sdstudio.scene-recipes.v2';
const legacyKey = 'sdstudio.scene-recipes.v1';

export function readRecipes(): SceneRecipe[] {
  const items = JSON.parse(
    localStorage.getItem(storageKey) ?? localStorage.getItem(legacyKey) ?? '[]',
  );
  if (!Array.isArray(items) || !items.every(validRecipe))
    throw Error('저장된 조합을 읽을 수 없습니다.');
  return items;
}

// JSON objects ignore property order; the order of cuts and characters matters.
function recipeKey(recipe: SceneRecipe) {
  return JSON.stringify(recipe, (_key, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value))
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, value[key]]),
      );
    return value;
  });
}

export function mergeBackupRecipes(
  current: SceneRecipe[],
  incoming: SceneRecipe[],
): SceneRecipe[] {
  const named = new Map<string, SceneRecipe[]>();
  current.forEach((item) => {
    const existing = named.get(item.name);
    if (existing) existing.push(item);
    else named.set(item.name, [item]);
  });
  const additions: SceneRecipe[] = [];
  incoming.forEach((item) => {
    const existing = named.get(item.name);
    if (existing) {
      const key = recipeKey(item);
      if (existing.some((entry) => recipeKey(entry) !== key))
        throw new ProjectError('PROJECT_CONFLICT');
    } else {
      named.set(item.name, [item]);
      additions.push(structuredClone(item));
    }
  });
  return additions.length ? [...current, ...additions] : current;
}
