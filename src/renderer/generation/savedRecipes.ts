import { tx } from '../../interfaceLanguage';
import { ProjectError } from '../../workspaceProject';
import { validRecipe } from './sceneRecipe';
import type { SceneRecipe } from './sceneRecipe';

export const storageKey = 'sdstudio.scene-recipes.v2';
const legacyKey = 'sdstudio.scene-recipes.v1';
export interface RecipeShelf {
  active: SceneRecipe[];
  trash: SceneRecipe[];
}

export const recipesUsingPreset = (shelf: RecipeShelf, id: string) =>
  (['active', 'trash'] as const).flatMap((area) =>
    shelf[area].flatMap((recipe, index) =>
      recipe.styleId === id || recipe.characterIds.includes(id)
        ? [{ name: recipe.name, index, deleted: area === 'trash' }]
        : [],
    ),
  );

export function readRecipeShelf(): RecipeShelf {
  const items = JSON.parse(
    localStorage.getItem(storageKey) ?? localStorage.getItem(legacyKey) ?? '[]',
  );
  if (Array.isArray(items) && items.every(validRecipe)) return { active: items, trash: [] };
  if (items?.version === 3 && Array.isArray(items.active) && items.active.every(validRecipe) &&
      Array.isArray(items.trash) && items.trash.every(validRecipe))
    return { active: items.active, trash: items.trash };
  throw Error(tx('저장된 조합을 읽을 수 없습니다.'));
}

export function readRecipes(): SceneRecipe[] {
  return readRecipeShelf().active;
}

function writeShelf(shelf: RecipeShelf) {
  localStorage.setItem(storageKey, JSON.stringify(shelf.trash.length ? {version: 3, ...shelf} : shelf.active));
}

export function writeRecipes(active: SceneRecipe[]) {
  writeShelf({ active, trash: readRecipeShelf().trash });
}

export type ShelfAction = 'trash' | 'restore' | 'purge' | 'delete-active';
export function changeRecipeShelf(
  before: RecipeShelf,
  indices: number[],
  action: ShelfAction,
) {
  if (JSON.stringify(before) !== JSON.stringify(readRecipeShelf()))
    throw Error(tx('저장 조합이 변경됐습니다. 목록을 새로 읽어 주세요.'));
  const fromActive = action === 'trash' || action === 'delete-active';
  const source = fromActive ? before.active : before.trash;
  const selected = new Set(indices);
  const moved = source.filter((_, i) => selected.has(i));
  if (!moved.length || moved.length !== selected.size)
    throw Error(tx('선택한 조합을 확인하세요.'));
  const remaining = source.filter((_, i) => !selected.has(i));
  if (action === 'restore') {
    const names = new Set(before.active.map((item) => item.name));
    for (const item of moved) {
      if (names.has(item.name))
        throw Error(
          tx('‘{0}’ 이름이 겹칩니다. 저장 목록에서 그 이름을 비우고 한 개씩 복원하세요.', item.name),
        );
      names.add(item.name);
    }
  }
  const next =
    fromActive
      ? { active: remaining, trash: action === 'trash' ? [...before.trash, ...moved] : before.trash }
      : {
          active:
            action === 'restore' ? [...before.active, ...moved] : before.active,
          trash: remaining,
        };
  writeShelf(next);
  return next;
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
