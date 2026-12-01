import { draftSize, modelId, MODELS } from '../../workspaceCatalog';
import { sceneReferences } from '../../workspaceReference';
import type { WorkspaceScene } from '../preview/workspaceDraft';

export default function RecipeSourceSummary({ scene }: { scene: WorkspaceScene }) {
  const { width, height } = draftSize(scene.draft);
  return (
    <p className="recipe-source-summary">
      예약 검토 시 선택한 씬 <strong>{scene.name}</strong> · {MODELS[modelId(scene.draft)]} ·{' '}
      {width}×{height} · 씬 참조 {sceneReferences(scene.draft).length}장
    </p>
  );
}
