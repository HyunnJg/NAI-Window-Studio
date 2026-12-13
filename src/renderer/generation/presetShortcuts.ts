import { tx } from '../../interfaceLanguage';
import { useState } from 'react';
import type { PresetKind, PromptPreset } from '../../promptLibrary';
import { libraryId, LIBRARY_LIMITS } from '../../promptLibrary';

interface Shortcuts {
  favorites: string[];
  recent: string[];
}

const storageKey = 'nai-window-studio.preset-shortcuts.v1';

export function readShortcuts(raw?: string): Shortcuts {
  try {
    const data = JSON.parse(raw ?? localStorage.getItem(storageKey) ?? '{}');
    const ids = (items: unknown, limit: number): string[] => {
      if (!Array.isArray(items)) return [];
      const unique = [...new Set(items.slice(0, LIBRARY_LIMITS.entries))];
      unique.forEach(libraryId);
      return unique.slice(0, limit);
    };
    return {
      favorites: ids(data.favorites, LIBRARY_LIMITS.entries),
      recent: ids(data.recent, 5),
    };
  } catch {
    return { favorites: [], recent: [] };
  }
}

export function changeShortcuts(
  previous: Shortcuts,
  id: string,
  action: 'star' | 'apply',
  presets: PromptPreset[],
): Shortcuts {
  // Keep a trashed preset's star available on restore. Drop purged IDs.
  const known = new Set(presets.map((p) => p.id));
  const favorites = previous.favorites.filter((key) => known.has(key));
  const recent = previous.recent.filter((key) => known.has(key));
  if (action === 'apply') {
    return {
      favorites,
      recent: [id, ...recent.filter((key) => key !== id)].slice(0, 5),
    };
  }
  return {
    favorites: favorites.includes(id)
      ? favorites.filter((key) => key !== id)
      : [...favorites, id],
    recent,
  };
}

export function usePresetShortcuts(presets: PromptPreset[]) {
  const [shortcuts, setShortcuts] = useState(() => readShortcuts());
  const change = (id: string, action: 'star' | 'apply') => {
    const next = changeShortcuts(shortcuts, id, action, presets);
    setShortcuts(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Session-only shortcuts when storage is unavailable.
    }
  };
  return { shortcuts, change };
}

export function groupPresets(
  presets: PromptPreset[],
  kind: PresetKind,
  shortcuts: Shortcuts,
) {
  const available = presets.filter((p) => !p.deleted && p.kind === kind);
  const left = new Map(available.map((p) => [p.id, p]));
  const take = (ids: string[]) =>
    ids.flatMap((id) => {
      const entry = left.get(id);
      left.delete(id);
      return entry ? [entry] : [];
    });
  return [
    { label: tx('즐겨찾기'), entries: take(shortcuts.favorites) },
    { label: tx('최근 적용'), entries: take(shortcuts.recent) },
    { label: tx('저장한 프리셋'), entries: [...left.values()] },
  ].filter((group) => group.entries.length);
}
