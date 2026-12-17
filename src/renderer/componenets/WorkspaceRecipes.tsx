import { tx } from '../../interfaceLanguage';
import { flushSync } from 'react-dom';
import { Dispatch, SetStateAction } from 'react';
import { PROJECT_LIMITS } from '../../workspaceProject';
import { ProjectController } from '../projects/projectController';
import type { WorkspaceState } from '../preview/workspaceDraft';
import { runtimeOptions } from '../runtime';
import { matchRecipeScenes } from '../generation/sceneRecipe';
import { previewShots } from '../generation/shotPreview';
import { ReviewWorkspace } from './VibeReviewActions';
import type { ProjectView } from '../projects/projectController';
import type { ProjectImage } from '../../workspaceProject';
import type { WorkspaceGenerationControls } from '../generation/useWorkspaceGeneration';
import SceneRecipePanel from './SceneRecipePanel';

type RecipeProps = React.ComponentProps<typeof SceneRecipePanel>;
type Props = Pick<RecipeProps,
  'onPreview' | 'browserControls' | 'manage' | 'onManage' | 'draftReceiver' | 'usageReader' |
  'presets' | 'base' | 'baseLabel' | 'vibeOpen' | 'openVibeTools' | 'onRevisePrompt' |
  'onVibeClose' | 'onSettings' | 'onReveal' | 'sources' | 'disabled'
> & {
  generation: Pick<WorkspaceGenerationControls,
    'setRetakeId' | 'setSceneIds' | 'editRepeats' | 'prepareQueue' | 'repeats' |
    'interruption' | 'intervalValid'
  >;
  view: ProjectView;
  sceneLabels: string[];
  operation: React.MutableRefObject<boolean>;
  project: ProjectController;
  setState: Dispatch<SetStateAction<WorkspaceState>>;
  closeLibrary: () => void;
  refreshPicks: () => void;
  editResult: (image: ProjectImage, source: Blob, width: number, height: number) => void;
  setShotPreview: (preview: { plan: ReturnType<typeof previewShots>; review: () => void }) => void;
};

export default function WorkspaceRecipes({
  generation, view, sceneLabels, operation, project, setState, closeLibrary, refreshPicks,
  editResult, setShotPreview, ...panel
}: Props) {
  const { setRetakeId, setSceneIds, editRepeats, prepareQueue, repeats, interruption, intervalValid } = generation;
  const { sources: recipeSources } = panel;
  return (
    <ReviewWorkspace.Provider value={{
      images: view.imageRecords,
      scenes: new Map(recipeSources.map((s, i) => [s.id, sceneLabels[i]])),
      refreshPicks,
      mask: editResult,
      preview: (ids, count, current) => {
        if (operation.current || !current()) throw Error(tx('프로젝트가 변경되었습니다.'));
        const plan = previewShots(recipeSources, { ids }, count, view);
        setShotPreview({ plan, review: () => {
          if (!current() || operation.current) return;
          panel.onVibeClose();
          setSceneIds(ids);
          editRepeats(String(count));
          void prepareQueue(false, ids, undefined, count).then((prepared) => setRetakeId(prepared?.queueId));
        } });
      },
    }}>
      <SceneRecipePanel
        {...panel}
        key={`${view.inputEpoch}:${view.restoredLibraryEpoch}`}
        repeats={repeats}
        offline={runtimeOptions.offline}
        onRepeats={editRepeats}
        canPrepare={
          !interruption && !runtimeOptions.offline && intervalValid
        }
        onCreate={(scenes, repeatCount) => {
          const existing = project.content().scenes;
          const { ids, additions } = matchRecipeScenes(existing, scenes);
          if (existing.length + additions.length > PROJECT_LIMITS.scenes)
            throw Error(tx('프로젝트에 조합을 담을 씬 자리가 부족합니다.'));
          flushSync(() => {
            setState((old) => ({
              ...old,
              scenes: [...existing, ...additions],
            }));
            setSceneIds(ids);
            closeLibrary();
          });
          void prepareQueue(false, ids, undefined, repeatCount);
        }}
      />
    </ReviewWorkspace.Provider>
  );
}
