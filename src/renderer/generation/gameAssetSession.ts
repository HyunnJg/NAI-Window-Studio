import {
  gameAssetFilename,
  initialGameAssetRows,
  suggestedExpressionId,
} from '../../gameAssetExport';
import type { GameAssetRow } from '../../gameAssetExport';
import type { ProjectImage } from '../../workspaceProject';

export interface GameAssetSession {
  cuts: Map<string, { draft: GameAssetRow; expressionEdit?: string }>;
  language: 'ko' | 'en';
  expected: string[];
}

export function createGameAssetSession(): GameAssetSession {
  return { cuts: new Map(), language: 'ko', expected: [] };
}

export function restoreGameAssetRows(
  session: GameAssetSession,
  images: ProjectImage[],
  scenes: { id: string; name: string }[],
) {
  const used = new Set<string>();
  const filename = (draft: GameAssetRow, expressionEdit?: string) =>
    gameAssetFilename({
      ...draft,
      expressionId: expressionEdit ?? suggestedExpressionId(draft.expressionId, session.language),
    }).toLowerCase();
  for (const { draft, expressionEdit } of session.cuts.values()) {
    used.add(filename(draft, expressionEdit));
  }
  return initialGameAssetRows(images, scenes).map((row) => {
    const remembered = session.cuts.get(row.imageId);
    if (remembered) return { ...remembered.draft };
    // Only a newly picked cut may take a different suggested number.
    if (used.has(filename(row))) {
      row.variant = 1;
      while (row.variant < 999 && used.has(filename(row))) row.variant++;
    }
    used.add(filename(row));
    return row;
  });
}
