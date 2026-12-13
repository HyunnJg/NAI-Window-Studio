import { tx } from '../../interfaceLanguage';
import { draftSize, modelId, MODELS } from '../../workspaceCatalog';
import { sceneReferences } from '../../workspaceReference';
import type { WorkspaceScene } from '../preview/workspaceDraft';

export type RecipeSource = { label: string; draft: WorkspaceScene['draft'] };

export default function RecipeSourceSummary({ label, draft }: RecipeSource) {
  const { width, height } = draftSize(draft);
  return (
    <p className="recipe-source-summary">{tx('예약 검토 시 선택한 씬 ')}<strong>{label}</strong> · {MODELS[modelId(draft)]} ·{' '}{tx('{0}×{1} · 씬 참조 {2}장', width, height, sceneReferences(draft).length)}</p>
  );
}
