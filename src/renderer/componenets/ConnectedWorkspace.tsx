import { PRODUCT_NAME } from '../../appIdentity';
import { flushSync } from 'react-dom';
import {
  useEffect,
  useMemo,
  useCallback,
  useState,
  useRef,
  useSyncExternalStore,
  Dispatch,
  SetStateAction,
  type ReactNode,
} from 'react';
import WorkspaceManager from './WorkspaceManager';
import type { ManagementTab } from './WorkspaceManager';
import type { PresetLibraryLeave } from './PromptLibrary';
import WorkspaceSplitter from './WorkspaceSplitter';
import PromptPiecePanel from './PromptPiecePanel';
import ModelSizeControls from './ModelSizeControls';
import {
  draftSize,
  allowedSize,
  modelId,
  MODELS,
  characterLimit,
} from '../../workspaceCatalog';
/* eslint no-void: off, jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] -- Promise effects and explicit htmlFor/id controls. */
import {
  DEFAULT_QUEUE_INTERVAL,
  isQueueInterval,
} from '../../workspaceGeneration';
import type {
  GenerationClient,
  GenerationPlan,
  GenerationReply,
  GenerationFailure,
  ResultInpaint,
  GeneratedProject,
  GenerationQueuePlan,
  GenerationQueueState,
  GenerationQueueStatus,
} from '../../workspaceGeneration';
import {
  PROJECT_LIMITS,
  ProjectError,
  isProjectCapacityCode,
} from '../../workspaceProject';
import type {
  ProjectCapacityCode,
  ResultTrashReport,
  ProjectClient,
} from '../../workspaceProject';
import {
  ProjectController,
  projectErrorMessage,
} from '../projects/projectController';
import type { WorkspaceState, WorkspaceDraft } from '../preview/workspaceDraft';
import { appendWorkspaceScene } from '../generation/connectedDraft';
import { selectWorkspaceScene } from '../preview/workspaceDraft';
import { runtimeOptions } from '../runtime';
import WorkspaceProjectControls from './WorkspaceProjectControls';
import ImageAnlasBalance from './ImageAnlasBalance';
import SceneRecipePanel, { type RecipeBrowserControls } from './SceneRecipePanel';
import LibraryBrowser from './LibraryBrowser';
import { matchRecipeScenes, sceneOptionLabels } from '../generation/sceneRecipe';
import type { SceneRecipe } from '../generation/sceneRecipe';
import type { WildcardSweep } from '../../workspaceGeneration';
import WildcardShots from './WildcardShots';
import ConnectedQueueControls from './ConnectedQueueControls';
import ConnectedCharacters from './ConnectedCharacters';
import ConnectedImageHistory from './ConnectedImageHistory';
import PNGMetadataImport from './PNGMetadataImport';
import PromptLibrary from './PromptLibrary';
import WorkspaceMaskEditor from './WorkspaceMaskEditor';
import type { MaskImages } from './WorkspaceMaskEditor';
import WorkspaceImageChoice from './WorkspaceImageChoice';
import DirectorTools from './DirectorTools';
import PromptField from './PromptField';
import SamplingControls from './SamplingControls';
import { samplingLabel } from '../../workspaceSampling';
import PromptScopeTabs, { type PromptTab } from './PromptScopeTabs';
import { resultLabel } from '../../workspaceProject';
import ImageConverter from './ImageConverter';
import WorkspaceResultTrash from './WorkspaceResultTrash';
import {
  matchingPreset,
  presetTextKey,
} from '../generation/presetPresentation';
import type { PresetUse } from '../generation/presetPresentation';
import needsSingleUsageConfirmation from '../generation/workspaceUx';
import ConnectedReference from './ConnectedReference';
import {
  REFERENCE_LIMITS,
  REFERENCE_ROLES,
  REFERENCE_COST_NOTICE,
  REFERENCE_ANLAS,
  VARIATION_DEFAULTS,
  isInpaintPurpose,
  sceneReferences,
  setSceneReferences,
} from '../../workspaceReference';
import type {
  ImagePurpose,
  WorkspaceReference,
} from '../../workspaceReference';
import { hasActiveCharacterPrompt } from '../../workspaceCharacterInput';

import { applyPromptPreset, presetContent } from '../../promptLibrary';
import type {
  PresetKind,
  PromptPreset,
  LibrarySnapshot,
} from '../../promptLibrary';
import {
  generationMessage,
  queueItemLabel,
  availableQueueSceneIds,
  queueOutcome,
  ANLAS_STEP_WARNING,
  requiresAnlasWarning,
} from '../generation/generationPresentation';
import './PreviewWorkspace.css';
import { transparentBackgroundTags } from '../../workspaceGenerationSettings';
import './ConnectedWorkspace.css';

function unwrap<T>(reply: GenerationReply<T>): T {
  if (!reply.ok) throw reply;
  return reply.value;
}
interface Props {
  state: WorkspaceState;
  setState: Dispatch<SetStateAction<WorkspaceState>>;
  project: ProjectController;
  projectLocked: boolean;
  darkMode: boolean;
  onBusyChange: (busy: boolean) => void;
  onOpenAuth: () => void;
  themePicker: ReactNode;
}
// Approval is scoped to the per-output reference count within this renderer session.
const acknowledgedReferenceCounts = new Set<number>();

function referenceSummary(ref: NonNullable<GenerationPlan['reference']>) {
  const cards = [ref, ...ref.additional].map(
    (r) =>
      `${REFERENCE_ROLES[r.role]} 강도 ${r.strength}${r.preferSameOutfit ? ', 같은 의상 우선' : ''}`,
  );
  return `참조 ${ref.count}장 (${cards.join(' / ')})`;
}

export default function ConnectedWorkspace({
  state,
  setState,
  project,
  projectLocked,
  darkMode,
  onBusyChange,
  onOpenAuth,
  themePicker,
}: Props) {
  const client: GenerationClient = window.electron.generation;
  const { projects }: { projects: ProjectClient } = window.electron;
  const view = useSyncExternalStore(project.subscribe, project.getSnapshot);
  const sceneLabels = useMemo(
    () => sceneOptionLabels(state.scenes),
    [state.scenes],
  );
  const recipeSources = useMemo(
    () =>
      state.scenes.map((scene) =>
        scene.id === state.selectedSceneId
          ? { ...scene, draft: state.draft }
          : scene,
      ),
    [state.scenes, state.selectedSceneId, state.draft],
  );
  const operation = useRef(false);
  const selectedIndex = recipeSources.findIndex(
    (s) => s.id === state.selectedSceneId,
  );
  const recipeBase = recipeSources[selectedIndex];
  const selectedSceneLabel = sceneLabels[selectedIndex];
  const generationEpoch = useRef(0);
  const [phase, setPhase] = useState('');
  const [singlePlan, setSinglePlan] = useState<GenerationPlan & { resumeMask?: MaskImages }>();
  const singleConfirmation = useRef<HTMLElement>(null);
  const [queuePlan, setQueuePlan] = useState<GenerationQueuePlan>();
  const [queue, setQueue] = useState<GenerationQueueState>();
  const [aiStartedQueueId, setAiStartedQueueId] = useState<string>();
  const [sceneIds, setSceneIds] = useState<string[]>([]);
  const [repeats, setRepeats] = useState('2');
  const [intervalText, setIntervalText] = useState(() => {
    const saved = localStorage.getItem('workspace.queueIntervalSeconds');
    return saved?.trim() && isQueueInterval(Number(saved))
      ? saved
      : String(DEFAULT_QUEUE_INTERVAL);
  });
  const intervalValid =
    intervalText.trim() !== '' && isQueueInterval(Number(intervalText));
  const availableSceneIds = availableQueueSceneIds(sceneIds, state.scenes);
  const sceneNames = useRef<{ id: string; name: string }[]>([]);
  sceneNames.current = [
    ...state.scenes,
    ...(queue?.items.map((item) => ({
      id: item.sceneId,
      name: item.sceneName,
    })) ?? []),
  ];
  const revisionRef = useRef(view.revision);
  revisionRef.current = view.revision;
  const [discardConfirmed, setDiscardConfirmed] = useState(false);
  const [interruption, setInterruption] = useState<string>();
  const [pending, setPending] = useState(false);
  const [storageStopped, setStorageStopped] = useState(false);
  const [active, setActive] = useState(false);
  const [feedback, setMessage] = useState<
    | string
    | { code: ProjectCapacityCode; projectId: string; inputEpoch: number }
  >('');
  const capacity =
    typeof feedback === 'object' &&
    feedback.projectId === view.id &&
    feedback.inputEpoch === view.inputEpoch
      ? feedback
      : undefined;
  const textFeedback = typeof feedback === 'string' ? feedback : '';
  const message = capacity ? projectErrorMessage(capacity.code) : textFeedback;
  const showGenerationFailure = (error: unknown) => {
    const failure = error as Partial<GenerationFailure>;
    const { id, inputEpoch } = project.getSnapshot();
    if (
      id &&
      isProjectCapacityCode(failure?.code) &&
      !failure.mayHaveReachedServer &&
      !failure.pendingResult
    )
      setMessage({ code: failure.code, projectId: id, inputEpoch });
    else setMessage(generationMessage(error, sceneNames.current));
  };
  const images = view.imageRecords;
  const [trashReport, setTrashReport] = useState<ResultTrashReport>();
  const [resultTrashOpen, setResultTrashOpen] = useState(false);
  const [lastTrashedImage, setLastTrashedImage] = useState<{
    projectId: string;
    imageIds: string[];
  }>();
  const undoImageIds = lastTrashedImage?.projectId === view.id
    ? view.trashedImages.filter((image) => lastTrashedImage?.imageIds.includes(image.id)).map((image) => image.id)
    : [];
  const [pinned, setPinned] = useState<{
    projectId: string;
    imageId: string;
    knownImages: Set<string>;
  }>();
  const pinnedImage =
    pinned && pinned.projectId === view.id
      ? images.find((image) => image.id === pinned.imageId)
      : undefined;
  const result = pinnedImage ?? images.at(-1);
  const selected = result?.id ?? '';
  const editParent = result?.origin === 'edited' && result.sourceId;
  const parentIndex = editParent ? images.findIndex(image => image.id === editParent) : -1;
  const editSourceLabel = parentIndex >= 0 ? `원본 결과 ${parentIndex + 1}` : editParent ? `원본 ${editParent.slice(0, 8)}` : '외부 이미지';
  useEffect(() => {
    if (pinned && !pinnedImage) setPinned(undefined);
  }, [pinned, pinnedImage]);
  const newResultCount =
    pinnedImage && pinned
      ? images.filter(
          (image) => image.origin !== 'v3-pick' && !pinned.knownImages.has(image.id),
        ).length
      : 0;
  const [canvasHost, setCanvasHost] = useState<HTMLDivElement | null>(null);
  const reviewControls = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{
    projectId: string;
    id: string;
    url: string;
    blob: Blob;
  }>();
  const [directorSource, setDirectorSource] = useState<{ blob: Blob; sceneId: string; sourceId?: string }>();
  useEffect(() => setDirectorSource(undefined), [view.inputEpoch, state.selectedSceneId]);
  const [decodedURL, setDecodedURL] = useState('');
  const resultImage = useRef<HTMLImageElement>(null);
  const imageURL =
    preview && preview.projectId === view.id && preview.id === selected
      ? preview.url
      : '';
  const [importFile, setImportFile] = useState<File>();
  const [metadataUndo, setMetadataUndo] = useState<{
    before: WorkspaceDraft;
    after: WorkspaceDraft;
    characterId?: string;
    sceneId: string;
    epoch: number;
  }>();
  const canUndoMetadata =
    metadataUndo &&
    metadataUndo.after === state.draft &&
    metadataUndo.sceneId === state.selectedSceneId &&
    metadataUndo.epoch === view.inputEpoch;
  useEffect(() => {
    if (metadataUndo && !canUndoMetadata) setMetadataUndo(undefined);
  }, [metadataUndo, canUndoMetadata]);
  const [referencePreview, setReferencePreview] = useState<{
    hash: string;
    bytes: Uint8Array;
  }>();
  const liveScene = useRef(state.selectedSceneId);
  liveScene.current = state.selectedSceneId;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [libraryRequest, setLibraryRequest] = useState<{
    tab?: ManagementTab;
    kind: PresetKind;
    characterId?: string;
    initialId?: string;
  }>();
  const presetLeave = useRef<PresetLibraryLeave | null>(null);
  const [recipeHost, setRecipeHost] = useState<HTMLDivElement | null>(null);
  const leaveManager = (next: () => void) => {
    if (libraryRequest?.tab === 'browse' && libraryBlocking) return;
    if (presetLeave.current) presetLeave.current(next);
    else next();
  };
  const [maskImages, setMaskImages] = useState<MaskImages>();
  const [imageChoice, setImageChoice] = useState<File>();
  const [presets, setPresets] = useState<PromptPreset[]>([]);
  const recipeUses = useRef<(token: string) => string[]>(null);
  const copyRecipe = useRef<(draft: SceneRecipe) => void>(null);
  const recipeBrowser = useRef<RecipeBrowserControls>(null);
  const [presetUndo, setPresetUndo] = useState<{
    scene: string;
    epoch: number;
    before: WorkspaceDraft;
    beforeNaming?: import('../../resultNaming').NamingContext;
    after: string;
    name: string;
  }>();
  const [uses, setUses] = useState<
    (PresetUse & {
      sceneId: string;
      projectId?: string;
      fingerprint: string;
      inputEpoch: number;
    })[]
  >([]);
  const presetScope = useRef({ id: view.id, inputEpoch: view.inputEpoch });
  useEffect(() => {
    const previous = presetScope.current;
    presetScope.current = { id: view.id, inputEpoch: view.inputEpoch };
    if (previous.inputEpoch !== view.inputEpoch) setUses([]);
    else if (!previous.id && view.id)
      setUses((items) =>
        items.map((item) =>
          item.projectId === undefined ? { ...item, projectId: view.id } : item,
        ),
      );
  }, [view.id, view.inputEpoch]);
  const acceptLibrary = useCallback(
    (snapshot: LibrarySnapshot) => setPresets(snapshot.entries),
    [],
  );
  useEffect(() => {
    let alive = true;
    window.electron.promptLibrary
      .read()
      .then((reply) => {
        if (!reply.ok) throw Error(reply.code);
        if (alive) setPresets(reply.value.entries);
        return undefined;
      })
      .catch(() => {
        if (alive && view.restoredLibraryEpoch)
          setMessage('복원한 프리셋 목록을 읽지 못했습니다. 프리셋 관리 창에서 목록을 다시 열어 주세요.');
      });
    return () => {
      alive = false;
    };
  }, [view.restoredLibraryEpoch]);
  const [libraryBlocking, setLibraryBlocking] = useState(false);
  const [characterEpoch, setCharacterEpoch] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setMaskImages(undefined);
    setImportFile(undefined);
    setResultTrashOpen(false);
    setImageChoice(undefined);
    setLibraryRequest(undefined);
  }, [view.id, state.selectedSceneId, state.draft.family]);
  const [promptTab, setPromptTab] = useState<PromptTab>('prompt');
  const [vibeOpen, setVibeOpen] = useState(false);
  const [conversionIds, setConversionIds] = useState<string[] | null>(null);
  const [converterBusy, setConverterBusy] = useState(false);
  const [removeId, setRemoveId] = useState('');
  useEffect(() => {
    setVibeOpen(false);
    setRemoveId('');
  }, [state.selectedSceneId, view.inputEpoch]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<'input' | 'result'>('input');
  const queueConfirmation = useRef<HTMLElement>(null);
  useEffect(() => {
    if (queuePlan) {
      setMobilePane('result');
      setSidebarOpen(false);
      queueConfirmation.current?.scrollIntoView({ block: 'nearest' });
      queueConfirmation.current?.focus();
    }
  }, [queuePlan, mobilePane]);
  useEffect(() => {
    if (singlePlan || pending) {
      setMobilePane('result');
      setSidebarOpen(false);
    }
  }, [singlePlan, pending]);
  const busy = !!phase || pending || active;
  const locked = busy || projectLocked;
  const atSceneLimit = state.scenes.length >= PROJECT_LIMITS.scenes;
  const sceneCreationDisabled = locked || atSceneLimit || !!singlePlan || !!queuePlan;
  function addScene(kind: 'blank' | 'copy') {
    if (sceneCreationDisabled) return;
    const id = crypto.randomUUID();
    setState((old) => appendWorkspaceScene(old, kind, id));
    setRemoveId('');
    setSidebarOpen(false);
    setMobilePane('input');
  }
  const busyCallback = useRef(onBusyChange);
  busyCallback.current = onBusyChange;
  useEffect(() => () => busyCallback.current(false), []);
  const characterOverflow =
    characterLimit(state.draft) > 0 &&
    state.draft.characters.filter(hasActiveCharacterPrompt).length >
      characterLimit(state.draft);
  useEffect(() => {
    if (singlePlan) {
      singleConfirmation.current?.scrollIntoView({ block: 'nearest' });
      singleConfirmation.current?.focus();
    }
  }, [singlePlan, mobilePane]);
  useEffect(() => {
    let restored: string[] = [];
    try {
      const ids =
        view.id &&
        JSON.parse(
          localStorage.getItem(`workspace.lastShoot.${view.id}`) ?? '[]',
        );
      if (
        Array.isArray(ids) &&
        ids.length <= PROJECT_LIMITS.scenes &&
        ids.every((id) => typeof id === 'string')
      )
        restored = ids;
    } catch {
      /* An unavailable or outdated preference leaves manual selection available. */
    }
    setSceneIds(restored);
  }, [view.id]);
  useEffect(() => {
    setSceneIds((previous) => availableQueueSceneIds(previous, state.scenes));
  }, [state.scenes]);
  useEffect(() => setDiscardConfirmed(false), [pending]);
  useEffect(() => {
    onBusyChange(busy || libraryBlocking || converterBusy);
  }, [busy, libraryBlocking, converterBusy, onBusyChange]);
  useEffect(() => {
    let alive = true;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      const epoch = generationEpoch.current;
      try {
        const status = unwrap(await client.status());
        const knownRevision = revisionRef.current;
        const queued = unwrap(await client.queueStatus(knownRevision));
        if (alive && epoch === generationEpoch.current) {
          setQueue(queued.queue);
          const current = project.getSnapshot();
          if (
            queued.latest &&
            current.id === queued.latest.snapshot.project.id &&
            current.revision === knownRevision
          ) {
            project.acceptGenerated(queued.latest.snapshot);
          }
        }
        if (alive && epoch === generationEpoch.current) {
          setInterruption(status.interruption);
          setPending(status.pending || queueOutcome(queued.queue).pending);
          setActive(status.active || !!queued.queue?.running);
        }
      } catch {
        if (alive && epoch === generationEpoch.current)
          setMessage(
            '생성 상태를 확인하지 못했습니다. 요청을 다시 보내지 말고 앱 상태를 확인하세요.',
          );
      } finally {
        refreshing = false;
      }
    };
    void refresh();
    const timer = setInterval(refresh, 500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [client, project]);
  useEffect(() => {
    let alive = true;
    let url = '';
    const projectId = view.id;
    setPreview(undefined);
    if (projectId && selected)
      void client
        .image(projectId, selected)
        .then((reply) => {
          if (!alive) return undefined;
          const bytes = unwrap(reply);
          const blob = new Blob([Uint8Array.from(bytes)], { type: 'image/png' });
          url = URL.createObjectURL(blob);
          setPreview({ projectId, id: selected, url, blob });
          return undefined;
        })
        .catch((error) => {
          if (alive) setMessage(generationMessage(error, sceneNames.current));
        });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, view.id, selected]);
  const patch = (value: Partial<WorkspaceDraft>) => {
    setSinglePlan(undefined);
    setQueuePlan(undefined);
    setState((previous) => {
      const draft = { ...previous.draft, ...value };
      if (!draft.model) delete draft.model;
      if (!draft.sampling) delete draft.sampling;
      if (!draft.transparentBackground) delete draft.transparentBackground;
      return { ...previous, draft };
    });
  };
  const setSceneImage = <K extends ImagePurpose>(
    purpose: K,
    image?: WorkspaceDraft[K],
  ) => {
    setSinglePlan(undefined);
    setQueuePlan(undefined);
    setState((previous) => {
      const draft = { ...previous.draft };
      if (purpose === 'inpaintSource') delete draft.inpaintMask;
      if (image) draft[purpose] = image;
      else delete draft[purpose];
      return { ...previous, draft };
    });
  };
  const changeReferences = (references: WorkspaceReference[]) => {
    setSinglePlan(undefined);
    setQueuePlan(undefined);
    setState((previous) => {
      const draft = { ...previous.draft };
      setSceneReferences(draft, references);
      return { ...previous, draft };
    });
  };
  const attachImage = async (
    source: File | { projectId: string; imageId: string },
    purpose: ImagePurpose,
    replaceReferenceId?: string,
  ) => {
    if (operation.current || locked) return false;
    operation.current = true;
    generationEpoch.current += 1;
    setPhase('reference');
    setMessage('');
    setSinglePlan(undefined);
    setQueuePlan(undefined);
    const sceneId = state.selectedSceneId;
    try {
      if (
        (isInpaintPurpose(purpose)
          ? state.draft.model !== 'nai-diffusion-3'
          : state.draft.family !== 'v5') ||
        (purpose === 'reference' &&
          state.draft.model === 'nai-diffusion-5-full-medium') ||
        (source instanceof File &&
          (source.size > REFERENCE_LIMITS.sourceBytes || source.size === 0))
      )
        throw new ProjectError('PROJECT_INPUT');
      if (!(await project.save())) return false;
      const saved = project.getSnapshot();
      let bytes: Uint8Array;
      if (source instanceof File)
        bytes = new Uint8Array(await source.arrayBuffer());
      else {
        if (source.projectId !== saved.id) return false;
        bytes = unwrap(await client.image(source.projectId, source.imageId));
      }
      if (
        !mounted.current ||
        liveScene.current !== sceneId ||
        project.getSnapshot().id !== saved.id
      )
        return false;
      const imported = unwrap(
        await client.importReference(
          saved.id!,
          saved.revision!,
          bytes,
          purpose,
          purpose === 'reference'
            ? (replaceReferenceId ?? 'append')
            : undefined,
        ),
      );
      if (
        !mounted.current ||
        liveScene.current !== sceneId ||
        project.getSnapshot().id !== saved.id
      )
        return false;
      setReferencePreview({
        hash: imported.asset.uploadHash,
        bytes: imported.preview,
      });
      if (purpose === 'inpaintSource') {
        setSceneImage(purpose, imported.asset);
        setMaskImages({
          source: new Blob([new Uint8Array(imported.preview)], {
            type: 'image/png',
          }),
          width: imported.asset.width,
          height: imported.asset.height,
        });
      } else if (purpose === 'inpaintMask')
        setSceneImage(purpose, imported.asset);
      else if (purpose === 'img2img')
        setSceneImage(purpose, {
          ...imported.asset,
          strength:
            state.draft.img2img?.strength ?? VARIATION_DEFAULTS.strength,
          noise: state.draft.img2img?.noise ?? VARIATION_DEFAULTS.noise,
        });
      else {
        const refs = sceneReferences(state.draft);
        const target = refs.find((r) => r.id === replaceReferenceId);
        const reference = {
          ...imported.asset,
          role: target?.role ?? 'character',
          strength: target?.strength ?? 1,
          preferSameOutfit: target?.preferSameOutfit ?? false,
        } satisfies WorkspaceReference;
        changeReferences(
          target
            ? refs.map((r) => (r.id === target.id ? reference : r))
            : [...refs, reference],
        );
      }
      setMessage('');
      return true;
    } catch (error) {
      if (mounted.current)
        setMessage(generationMessage(error, sceneNames.current));
      return false;
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      if (mounted.current) setPhase('');
    }
  };
  const editMask = async () => {
    if (locked || operation.current || !state.draft.inpaintSource) return;
    operation.current = true;
    setPhase('image');
    const scene = state.selectedSceneId;
    try {
      if (!(await project.save())) return;
      const id = project.getSnapshot().id!;
      const read = async (purpose: ImagePurpose) =>
        new Blob(
          [
            new Uint8Array(
              unwrap(await client.referenceImage(id, scene, purpose)),
            ),
          ],
          { type: 'image/png' },
        );
      const [source, mask] = await Promise.all([
        read('inpaintSource'),
        state.draft.inpaintMask && read('inpaintMask'),
      ]);
      if (
        mounted.current &&
        id === project.getSnapshot().id &&
        scene === liveScene.current
      )
        setMaskImages({
          source,
          mask,
          width: state.draft.inpaintSource.width,
          height: state.draft.inpaintSource.height,
        });
    } catch (error) {
      if (mounted.current)
        setMessage(generationMessage(error, sceneNames.current));
    } finally {
      operation.current = false;
      if (mounted.current) setPhase('');
    }
  };
  const accept = (value: GeneratedProject, asNewProject = false) => {
    project.acceptGenerated(value.snapshot, asNewProject);
    setPinned(undefined);
    setMobilePane('result');
    setPending(false);
    setMessage('완료');
  };
  const prepare = async (edit?: ResultInpaint, sceneId = state.selectedSceneId) => {
    if (operation.current) return false;
    operation.current = true;
    generationEpoch.current += 1;
    setMessage('');
    setSinglePlan(undefined);
    setPhase('save');
    try {
      if (!(await project.save())) return false;
      const saved = project.getSnapshot();
      const prepared = unwrap(
        await client.prepare(saved.id!, saved.revision!, sceneId, edit),
      );
      if (edit) setMaskImages(undefined);
      if (
        needsSingleUsageConfirmation(
          prepared,
          acknowledgedReferenceCounts.has(prepared.reference?.count ?? 0),
        )
      ) {
        const resumeMask = edit && maskImages?.result ? {
          ...maskImages,
          mask: new Blob([Uint8Array.from(edit.mask)], { type: 'image/png' }),
          result: { ...maskImages.result, prompt: edit.prompt },
        } : undefined;
        setSinglePlan({ ...prepared, resumeMask });
        setPhase('single-confirm');
        return true;
      }
      setPhase('run');
      accept(unwrap(await client.run(prepared.ticket, true)));
      return true;
    } catch (error) {
      showGenerationFailure(error);
      setPending(!!(error as GenerationFailure).pendingResult);
      setStorageStopped(
        (error as GenerationFailure).projectCode === 'PROJECT_SERVICE_STOPPED',
      );
      if (edit) throw Error(generationMessage(error, sceneNames.current));
      return false;
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      setPhase((previous) => (previous === 'single-confirm' ? previous : ''));
    }
  };
  const confirmHighSteps = async () => {
    if (operation.current || !singlePlan) return;
    const { ticket } = singlePlan;
    operation.current = true;
    generationEpoch.current += 1;
    setSinglePlan(undefined);
    setMessage('');
    setPhase('run');
    if (singlePlan.reference)
      acknowledgedReferenceCounts.add(singlePlan.reference.count);
    try {
      accept(unwrap(await client.run(ticket, true)));
    } catch (error) {
      showGenerationFailure(error);
      setPending(!!(error as GenerationFailure).pendingResult);
      setStorageStopped(
        (error as GenerationFailure).projectCode === 'PROJECT_SERVICE_STOPPED',
      );
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      setPhase('');
    }
  };
  const retryResult = async (asNewProject = false) => {
    if (operation.current) return;
    operation.current = true;
    generationEpoch.current += 1;
    setPhase('run');
    setMessage('');
    try {
      const result = unwrap(await client.retrySave(asNewProject));
      if (
        !asNewProject &&
        project.getSnapshot().id !== result.snapshot.project.id
      ) {
        setPending(false);
        setMessage(
          `‘${result.snapshot.project.name}’ 프로젝트에 복구한 결과를 저장했습니다.`,
        );
      } else {
        accept(result, asNewProject);
      }
    } catch (error) {
      setStorageStopped(
        (error as GenerationFailure).projectCode === 'PROJECT_SERVICE_STOPPED',
      );
      showGenerationFailure(error);
      setPending(!!(error as GenerationFailure).pendingResult);
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      setPhase('');
    }
  };
  const cancel = async () => {
    try {
      unwrap(await client.cancel());
      if (phase === 'single-confirm' && singlePlan?.resumeMask)
        setMaskImages(singlePlan.resumeMask);
      setSinglePlan(undefined);
      setQueuePlan(undefined);
      if (phase === 'confirm' || phase === 'single-confirm') setPhase('');
      return true;
    } catch (error) {
      showGenerationFailure(error);
      return false;
    }
  };
  const acceptQueue = (value: GenerationQueueStatus) => {
    setActive(false);
    setQueue(value.queue);
    if (
      value.latest &&
      value.latest.snapshot.project.id === project.getSnapshot().id
    ) {
      project.acceptGenerated(value.latest.snapshot);
    }
    const outcome = queueOutcome(value.queue);
    const { error } = outcome;
    setPending(outcome.pending);
    setStorageStopped(outcome.storageStopped);
    if (error) {
      showGenerationFailure(error);
    } else setMessage(value.queue?.stopped ? '중지됨' : '완료');
  };
  const editRepeats = (value: string) => {
    setRepeats(value);
    setQueuePlan(undefined);
  };
  const prepareQueue = async (
    remaining = false,
    selectedIds = availableSceneIds,
    wildcard?: { sweep: WildcardSweep; count: number },
    count = Number(repeats),
  ) => {
    if (operation.current) return;
    operation.current = true;
    generationEpoch.current += 1;
    setPhase('save');
    setMessage('');
    setQueuePlan(undefined);
    try {
      if (!(await project.save())) return;
      const saved = project.getSnapshot();
      const prepared = unwrap(
        await (remaining
          ? client.prepareRemaining(
              queue!.id,
              saved.id!,
              saved.revision!,
              Number(intervalText),
            )
          : client.prepareQueue(
              saved.id!,
              saved.revision!,
              selectedIds,
              wildcard?.count ?? count,
              Number(intervalText),
              wildcard?.sweep,
            )),
      );
      const current = unwrap(await client.queueStatus(saved.revision));
      if (current.queue?.id !== prepared.queueId)
        unwrap({
          ok: false,
          code: 'CONFIRMATION_EXPIRED',
          mayHaveReachedServer: false,
        });
      setQueue(current.queue);
      // The first save assigns a project ID and clears the transient scene selection.
      if (!view.id && !remaining) setSceneIds(selectedIds);
      setQueuePlan(prepared);
      setPhase('confirm');
      return prepared;
    } catch (error) {
      try {
        setQueue(unwrap(await client.queueStatus()).queue);
      } catch {
        /* Keep the preparation error if metadata refresh fails. */
      }
      showGenerationFailure(error);
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      setPhase((previous) => (previous === 'confirm' ? previous : ''));
    }
  };
  const runQueue = async (fromAi = false) => {
    if (operation.current) return;
    operation.current = true;
    setAiStartedQueueId(fromAi ? queuePlan!.queueId : undefined);
    generationEpoch.current += 1;
    setPhase('queue-run');
    setMessage('');
    const { ticket, items } = queuePlan!;
    const scope = [...new Set(items.map((item) => item.sceneId))];
    if (view.id) {
      try {
        const ids = scope.every((id) => availableSceneIds.includes(id))
          ? availableSceneIds
          : scope;
        localStorage.setItem(
          `workspace.lastShoot.${view.id}`,
          JSON.stringify(ids),
        );
      } catch {
        /* Generation can proceed when profile preferences are unavailable. */
      }
    }
    setQueuePlan(undefined);
    try {
      acceptQueue(unwrap(await client.runQueue(ticket, true)));
    } catch (error) {
      showGenerationFailure(error);
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      setPhase('');
    }
  };
  const currentFailure = queueOutcome(queue).error;
  const mcpQueue = useRef<{ session: string; id: string }>();
  const mcpCommand = async ({ name, args, session }: {
    name: string; args: Record<string, unknown>; session: string;
  }) => {
    const current = project.getSnapshot();
    if (name === 'workspace_status') {
      const picks = current.id ? await projects.resultPicks(current.id) : undefined;
      if (picks && !picks.ok) throw Error('선별 목록을 읽지 못했습니다.');
      if (current.id !== project.getSnapshot().id) throw Error('프로젝트가 변경되었습니다.');
      const picked = new Set(picks?.ok ? picks.value : []);
      const visibleQueue = queue?.projectId === current.id ? queue : undefined;
      return {
        projectId: current.id, revision: current.revision, selectedSceneId: state.selectedSceneId,
        scenes: state.scenes.map(({ id, name: label }) => ({ id, name: label })),
        picked: current.imageRecords.filter(image => picked.has(image.id)).map(({ id, sceneId }) => ({ id, sceneId })),
        queue: visibleQueue && { id: visibleQueue.id, running: visibleQueue.running, stopped: visibleQueue.stopped,
          items: visibleQueue.items.map(({ sceneId, status, imageId }) => ({ sceneId, status, imageId })) },
      };
    }
    if (!current.id || args.projectId !== current.id) throw Error('열린 프로젝트를 다시 확인하세요.');
    if (name === 'prepare_shots') {
      const { sceneIds: ids, repeats: count } = args;
      if (args.revision !== current.revision || locked || operation.current || queuePlan || singlePlan ||
          interruption || runtimeOptions.offline || !intervalValid || libraryBlocking || converterBusy ||
          (queue?.items.some(item => item.status === 'pending') && !queue.stopped))
        throw Error('현재 작업 또는 예약을 확인하고 다시 요청하세요.');
      if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
          !ids.every(id => state.scenes.some(scene => scene.id === id)) ||
          typeof count !== 'number' || !Number.isInteger(count) || count < 1 || ids.length * count > 6)
        throw Error('기존 씬과 반복 수를 확인하세요. 한 번에 최대 6장입니다.');
      const prepared = await prepareQueue(false, ids, undefined, count);
      if (!prepared) throw Error('예약을 준비하지 못했습니다. 작업실 안내를 확인하세요.');
      mcpQueue.current = { session, id: prepared.queueId };
      return { projectId: current.id, queueId: prepared.queueId, total: prepared.total, intervalSeconds: prepared.intervalSeconds,
        items: prepared.items.map(({ sceneName, repeat }) => ({ sceneName, repeat })) };
    }
    if (!mcpQueue.current || mcpQueue.current.session !== session || args.queueId !== mcpQueue.current.id ||
        queue?.id !== args.queueId) throw Error('이 연결에서 준비한 예약을 확인하세요.');
    if (name === 'start_shots' && queuePlan?.queueId === args.queueId && !operation.current) {
      void runQueue(true);
      return { accepted: true, queueId: args.queueId };
    }
    if (name === 'stop_shots' && (queuePlan || phase === 'queue-run' || queue?.running)) {
      if (!(await cancel())) throw Error('중단 요청 결과를 작업실에서 확인하세요.');
      return { stopRequested: true, queueId: args.queueId };
    }
    throw Error('현재 예약 상태에서 실행할 수 없습니다.');
  };
  const latestMcpCommand = useRef(mcpCommand);
  latestMcpCommand.current = mcpCommand;
  useEffect(() => window.electron.studioMcp?.onCommand(command => latestMcpCommand.current(command)), []);
  const conflictSceneId =
    currentFailure?.code === 'QUEUE_INPUT_CHANGED'
      ? currentFailure.conflictSceneId
      : undefined;
  const excludedCount = conflictSceneId
    ? (queue?.items.filter(
        (item) => item.status === 'pending' && item.sceneId === conflictSceneId,
      ).length ?? 0)
    : 0;
  const conflict =
    conflictSceneId && excludedCount && queue?.projectId === view.id
      ? {
          sceneId: conflictSceneId,
          count: excludedCount,
          name:
            sceneNames.current.find((scene) => scene.id === conflictSceneId)
              ?.name ?? '예약 씬',
        }
      : undefined;
  const excludeConflict = async () => {
    if (operation.current || !conflict || !queue) return;
    operation.current = true;
    generationEpoch.current += 1;
    setPhase('exclude');
    try {
      const value = unwrap(
        await client.excludePendingScene(queue.id, conflict.sceneId, true),
      );
      setQueue(value.queue);
      setQueuePlan(undefined);
      setMessage('');
    } catch (error) {
      setMessage(generationMessage(error, sceneNames.current));
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      setPhase('');
    }
  };
  const showResult = (id: string) => {
    const projectId = view.id;
    if (projectId) {
      setPinned((previous) => ({
        projectId,
        imageId: id,
        knownImages:
          previous?.projectId === projectId
            ? previous.knownImages
            : new Set(
                [...images, ...view.trashedImages].map((image) => image.id),
              ),
      }));
    }
    setMobilePane('result');
    setSidebarOpen(false);
  };
  const chooseImage = () => {
    fileInput.current?.click();
  };
  const receiveImage = (file: File) => {
    if (locked || operation.current) return;
    if (file.size === 0 || file.size > REFERENCE_LIMITS.sourceBytes) {
      setMessage('32 MiB 이하의 이미지 한 장을 선택해 주세요.');
      return;
    }
    setMessage('');
    setImageChoice(file);
  };
  const openResultMask = () => {
    const img = resultImage.current;
    if (!img || !result || !preview || preview.id !== result.id) return;
    const { naturalWidth: width, naturalHeight: height } = img;
    if (!allowedSize(width, height)) {
      setMessage('이 컷은 V3 인페인팅을 지원하는 크기가 아닙니다. 가로·세로가 64의 배수이고 전체 3,145,728픽셀 이하여야 합니다.');
      return;
    }
    const scene = state.scenes.find(s => s.id === result.sceneId);
    if (!scene) {
      setMessage('이 컷의 원본 씬을 찾을 수 없습니다.');
      return;
    }
    const sceneDraft = scene.id === state.selectedSceneId ? state.draft : scene.draft;
    const { prompt } = result.origin ? sceneDraft : result.draft;
    setMaskImages({
      source: preview.blob, width, height,
      result: { imageId: result.id, sceneId: scene.id, prompt },
    });
  };
  const reuseResultImage = async (purpose: 'metadata' | 'reference' | 'img2img') => {
    if (locked || operation.current || !view.id || !result) return;
    if (purpose !== 'metadata') {
      await attachImage({ projectId: view.id, imageId: result.id }, purpose);
      return;
    }
    operation.current = true;
    generationEpoch.current += 1;
    setPhase('image');
    setMessage('');
    try {
      const bytes = unwrap(await client.image(view.id, result.id));
      if (
        !mounted.current ||
        project.getSnapshot().id !== view.id ||
        liveScene.current !== state.selectedSceneId
      )
        return;
      setImportFile(
        new File([new Uint8Array(bytes)], 'result.png', { type: 'image/png' }),
      );
    } catch (error) {
      setMessage(generationMessage(error, sceneNames.current));
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      setPhase('');
    }
  };
  const setResultDeleted = async (imageIds: string[], deleted: boolean | 'remove') => {
    if (operation.current || locked || !view.id) return '다른 작업이 끝난 뒤 다시 시도하세요.';
    operation.current = true;
    generationEpoch.current += 1;
    setSinglePlan(undefined);
    setQueuePlan(undefined);
    setPhase('result');
    setMessage('');
    try {
      if (!(await project.save())) {
        const { error } = project.getSnapshot();
        return error ? projectErrorMessage(error) : '프로젝트를 저장하지 못했습니다.';
      }
      const saved = project.getSnapshot();
      if (!mounted.current || saved.id !== view.id) return '프로젝트가 변경되었습니다.';
      const reply = await projects.setImageDeleted(
        saved.id!,
        saved.revision!,
        imageIds,
        deleted,
      );
      if (!reply.ok) throw new ProjectError(reply.code);
      if (!mounted.current || project.getSnapshot().id !== saved.id) return '프로젝트가 변경되었습니다.';
      project.acceptGenerated(reply.value);
      if (deleted === true) setLastTrashedImage({ projectId: saved.id!, imageIds });
      else setLastTrashedImage(previous => previous && {
        ...previous, imageIds: previous.imageIds.filter(key => !imageIds.includes(key)),
      });
    } catch (error) {
      if (error instanceof ProjectError) {
        project.reportError(error.code);
        setMessage(resultTrashOpen ? projectErrorMessage(error.code) : '');
        return projectErrorMessage(error.code);
      }
      const failure = generationMessage(error, sceneNames.current);
      setMessage(failure);
      return failure;
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      setPhase('');
    }
  };
  const emptyResultTrash = async (revision: string) => {
    if (operation.current || locked || !view.id || revision !== view.revision)
      return;
    operation.current = true;
    generationEpoch.current += 1;
    setSinglePlan(undefined);
    setQueuePlan(undefined);
    setTrashReport(undefined);
    setMessage('');
    setPhase('result');
    try {
      const reply = await projects.emptyResultTrash(view.id, revision, true);
      if (!reply.ok) throw new ProjectError(reply.code);
      if (!mounted.current || project.getSnapshot().id !== view.id) return;
      project.acceptGenerated(reply.value.snapshot);
      setLastTrashedImage(undefined);
      setTrashReport(reply.value.report);
    } catch (error) {
      if (error instanceof ProjectError) project.reportError(error.code);
      setMessage(
        error instanceof ProjectError
          ? projectErrorMessage(error.code)
          : generationMessage(error),
      );
    } finally {
      operation.current = false;
      generationEpoch.current += 1;
      if (mounted.current) setPhase('');
    }
  };
  const applyPresetDraft = (
    draft: WorkspaceDraft,
    characterId?: string,
    preset?: PresetUse,
  ) => {
    if (locked) return;
    setPresetUndo(
      preset
        ? {
            scene: state.selectedSceneId,
            epoch: view.inputEpoch,
            before: structuredClone(state.draft),
            beforeNaming: recipeBase?.naming,
            after: JSON.stringify(draft),
            name: preset.name,
          }
        : undefined,
    );
    setSinglePlan(undefined);
    setQueuePlan(undefined);
    setState((previous) => ({
      ...previous,
      draft,
      scenes: preset ? previous.scenes.map(s => s.id === previous.selectedSceneId
        ? { ...s, naming: { recipe: '', situation: '', number: 0, ...s.naming, preset: preset.name } } : s) : previous.scenes,
      selectedCharacter:
        characterId ??
        (draft.characters.some((c) => c.id === previous.selectedCharacter)
          ? previous.selectedCharacter
          : (draft.characters[0]?.id ?? '')),
    }));
    if (preset)
      setUses((previous) => [
        ...previous.filter(
          (item) =>
            !(
              item.sceneId === state.selectedSceneId &&
              item.projectId === view.id &&
              item.kind === preset.kind &&
              item.characterId === characterId
            ),
        ),
        {
          ...preset,
          characterId,
          sceneId: state.selectedSceneId,
          projectId: view.id,
          fingerprint: presetTextKey(draft, characterId),
          inputEpoch: view.inputEpoch,
        },
      ]);
    else
      setUses((previous) =>
        previous.filter(
          (item) =>
            item.sceneId !== state.selectedSceneId || item.projectId !== view.id,
        ),
      );
    setMessage('');
  };
  const quickPresetSelect = (kind: PresetKind, characterId?: string) => {
    const entries = presets.filter(
      (preset) => preset.kind === kind && !preset.deleted,
    );
    if (!entries.length) return null;
    const label =
      kind === 'main' ? '메인 프리셋 바로 적용' : '이 캐릭터에 프리셋 바로 적용';
    return (
      <select
        aria-label={label}
        value=""
        disabled={locked}
        onChange={(event) => {
          const preset = entries.find((entry) => entry.id === event.target.value);
          if (!preset) return;
          const next = applyPromptPreset(state.draft, presetContent(preset), {
            mode: 'replace',
            prompt: true,
            negative: true,
            presets: state.draft.family === 'v5',
            characterId,
          });
          applyPresetDraft(next, characterId, {
            id: preset.id,
            kind,
            name: preset.name,
            mode: 'replace',
            characterId,
          });
        }}
      >
        <option value="">{label}</option>
        {entries.map((preset) => (
          <option key={preset.id} value={preset.id}>
            {preset.name}
          </option>
        ))}
      </select>
    );
  };
  const activeUse = (kind: PresetKind, characterId?: string) =>
    uses.find(
      (item) =>
        item.sceneId === state.selectedSceneId &&
        item.inputEpoch === view.inputEpoch &&
        item.projectId === view.id &&
        item.kind === kind &&
        item.characterId === characterId,
    );
  const mainUse = activeUse('main');
  const matchedMain = matchingPreset(presets, state.draft);
  const mainLabel =
    mainUse?.name ?? (matchedMain ? `일치: ${matchedMain.name}` : undefined);
  const mainModified =
    !!mainUse && mainUse.fingerprint !== presetTextKey(state.draft);
  const characterLabels = Object.fromEntries(
    state.draft.characters.map((c) => {
      const use = activeUse('character', c.id);
      const matched = matchingPreset(presets, state.draft, c.id);
      const fallback = matched ? `일치: ${matched.name}` : '';
      return [
        c.id,
        use
          ? `${use.name}${use.fingerprint !== presetTextKey(state.draft, c.id) ? ' · 수정됨' : ''}`
          : fallback,
      ];
    }),
  );
  const referenceLimitReached =
    sceneReferences(state.draft).length >= REFERENCE_LIMITS.cards;
  const medium = state.draft.model === 'nai-diffusion-5-full-medium';
  const variation = state.draft.img2img;
  const size = draftSize(state.draft);
  const mismatchedVariation =
    !!variation &&
    (state.draft.family !== 'v5' ||
      variation.width !== size.width ||
      variation.height !== size.height);
  const inpaint = state.draft.inpaintSource;
  const canInpaint =
    state.draft.model === 'nai-diffusion-3' &&
    !state.draft.reference &&
    !variation;
  const mismatchedInpaint =
    !!inpaint &&
    (!canInpaint ||
      inpaint.width !== size.width ||
      inpaint.height !== size.height);
  let generateLabel = variation ? '변형 생성' : '이미지 생성';
  if (inpaint) generateLabel = '마스크 영역 생성';
  if (phase === 'save') generateLabel = '생성 중…';
  else if (phase === 'reference' || phase === 'image')
    generateLabel = '불러오는 중…';
  else if (phase === 'run' || phase === 'queue-run') generateLabel = '생성 중…';
  else if (pending) generateLabel = '결과 저장 필요';
  else if (singlePlan || queuePlan) generateLabel = '실행 확인 대기';
  return (
    <div
      className={`preview-workspace connected-workspace ${darkMode ? '' : 'pw-light'}`}
      data-testid="connected-workspace"
      data-mobile-pane={mobilePane}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = locked ? 'none' : 'copy';
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        event.stopPropagation();
        if (!locked && event.dataTransfer.files.length === 1)
          receiveImage(event.dataTransfer.files[0]);
        else if (!locked) setMessage('이미지 한 장을 선택해 주세요.');
      }}
    >
      <header className="pw-header">
        <div className="pw-brand">
          <span className="pw-brand-mark" aria-hidden="true" />
          <strong>{PRODUCT_NAME}</strong>
        </div>
        <span className="connected-connection">
          {runtimeOptions.offline ? '오프라인' : '온라인'}
        </span>
        <WorkspaceProjectControls controller={project} locked={locked} mode="bar" connected />
        <nav aria-label="작업실 화면">
          <button
            type="button"
            data-testid="open-vibe-editor"
            disabled={locked || runtimeOptions.offline}
            onClick={() => setVibeOpen(true)}
          >
            바이브 에디터
          </button>
          <button
            type="button"
            data-testid="open-prompt-library"
            disabled={locked}
            onClick={() => setLibraryRequest({ tab: 'browse', kind: 'main' })}
          >
            라이브러리
          </button>
          <button
            type="button"
            className="connected-mobile-switch"
            onClick={() =>
              setMobilePane(mobilePane === 'input' ? 'result' : 'input')
            }
          >
            {mobilePane === 'input' ? '이미지 보기' : '입력 편집'}
          </button>
          <button
            type="button"
            className="connected-sidebar-toggle"
            aria-expanded={sidebarOpen}
            aria-controls="connected-sidebar"
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            자동화
          </button>
          <button type="button" data-testid="open-image-converter" onClick={() => setConversionIds([])}>
            형식 변환
          </button>
          {themePicker}
          <button type="button" data-testid="open-api-settings" onClick={onOpenAuth}>API 관리</button>
        </nav>
      </header>
      {conversionIds && (
        <ImageConverter key={view.id} exportNameSource={view.exportNameSource} initialIds={conversionIds} projectId={view.id} images={images} scenes={state.scenes} selected={selected}
          onBusyChange={setConverterBusy} onClose={() => setConversionIds(null)} />
      )}
      <main className="connected-body">
        <WorkspaceSplitter side="left" />
        <WorkspaceSplitter side="right" />
        <section className="connected-input" aria-label="생성 입력">
          <div className="connected-input-scroll" data-testid="input-scroll">
            <fieldset disabled={locked}>
              <div className="connected-scene-select">
                <label htmlFor="live-scene">편집할 씬</label>
                <select
                  id="live-scene"
                  disabled={locked}
                  value={state.selectedSceneId}
                  onChange={(e) => {
                    setState((previous) =>
                      selectWorkspaceScene(previous, e.target.value),
                    );
                    setMobilePane('input');
                    setSidebarOpen(false);
                  }}
                >
                  {state.scenes.map((scene, index) => (
                    <option key={scene.id} value={scene.id}>
                      {sceneLabels[index]}
                    </option>
                  ))}
                </select>
                <button type="button" data-testid="add-scene" disabled={sceneCreationDisabled}
                  onClick={() => addScene('blank')}>
                  + 새 씬
                </button>
              </div>
              {atSceneLimit && <small>씬은 프로젝트당 {PROJECT_LIMITS.scenes}개까지 만들 수 있습니다.</small>}
              <details>
                <summary data-testid="manage-scene">씬 관리</summary>
                <button type="button" data-testid="duplicate-scene" disabled={sceneCreationDisabled}
                  onClick={() => addScene('copy')}>
                  현재 씬 복제
                </button>
                <button
                  type="button"
                  disabled={
                    state.scenes.length === 1 ||
                    !!queuePlan ||
                    !!singlePlan ||
                    !!queue?.items.some(
                      (item) =>
                        item.status === 'pending' &&
                        item.sceneId === state.selectedSceneId,
                    )
                  }
                  data-testid="remove-scene"
                  onClick={() => setRemoveId(state.selectedSceneId)}
                >
                  현재 씬 제거
                </button>
                {state.scenes.length === 1 && (
                  <small>프로젝트에는 편집할 씬이 하나 필요합니다.</small>
                )}
                {removeId === state.selectedSceneId && (
                  <div>
                    <p>
                      ‘{selectedSceneLabel}’ 씬을 편집 목록에서 제거할까요?
                      생성한 결과는 보관됩니다.
                    </p>
                    <button type="button" onClick={() => setRemoveId('')}>
                      취소
                    </button>
                    <button
                      data-testid="remove-scene-confirm"
                      type="button"
                      disabled={
                        !!queuePlan ||
                        !!singlePlan ||
                        !!queue?.items.some(
                          (item) =>
                            item.status === 'pending' &&
                            item.sceneId === removeId,
                        )
                      }
                      onClick={() => {
                        setState((old) => {
                          const next = old.scenes.find(
                            (item) => item.id !== removeId,
                          );
                          if (!next || old.selectedSceneId !== removeId)
                            return old;
                          const switched = selectWorkspaceScene(old, next.id);
                          return {
                            ...switched,
                            scenes: switched.scenes.filter(
                              (item) => item.id !== removeId,
                            ),
                          };
                        });
                        setSinglePlan(undefined);
                        setQueuePlan(undefined);
                        setRemoveId('');
                      }}
                    >
                      제거 확인
                    </button>
                  </div>
                )}
                {presetUndo?.scene === state.selectedSceneId &&
                  presetUndo.epoch === view.inputEpoch &&
                  presetUndo.after === JSON.stringify(state.draft) && (
                    <button
                      data-testid="undo-scene-preset"
                      type="button"
                      onClick={() => {
                        const { before } = presetUndo;
                        setState((old) => ({
                          ...old,
                          draft: before,
                          scenes: old.scenes.map(s => {
                            if (s.id !== old.selectedSceneId) return s;
                            const { naming, ...rest } = s;
                            return presetUndo.beforeNaming ? { ...rest, naming: presetUndo.beforeNaming } : rest;
                          }),
                          selectedCharacter: before.characters.some(
                            (c) => c.id === old.selectedCharacter,
                          )
                            ? old.selectedCharacter
                            : (before.characters[0]?.id ?? ''),
                        }));
                        setUses((old) =>
                          old.filter(
                            (u) => u.sceneId !== state.selectedSceneId,
                          ),
                        );
                        setPresetUndo(undefined);
                        setQueuePlan(undefined);
                        setSinglePlan(undefined);
                      }}
                    >
                      ‘{presetUndo.name}’ 적용 되돌리기
                    </button>
                  )}
              </details>
              <div className="connected-model-settings">
                <ModelSizeControls
                  key={state.selectedSceneId}
                  draft={state.draft}
                  patch={patch}
                />
              </div>
              {medium && (
                <p>
                  Medium은 14스텝과 고정 부정 프리셋을 사용합니다. 편집한 부정
                  입력은 High에서 다시 사용할 수 있습니다.
                  {state.draft.reference &&
                    ' 정밀 참조를 해제하거나 High를 선택하세요.'}
                </p>
              )}
              <ConnectedReference
                references={sceneReferences(state.draft)}
                supportsReferences={state.draft.family === 'v5' && !medium}
                projectId={view.id}
                sceneId={state.selectedSceneId}
                family={state.draft.family}
                locked={locked}
                preview={referencePreview}
                client={client}
                onFile={async (file) => receiveImage(file)}
                onChoose={chooseImage}
                variation={state.draft.img2img}
                onVariation={(asset) => setSceneImage('img2img', asset)}
                onChange={changeReferences}
                onReplace={(file, id) =>
                  void attachImage(file, 'reference', id)
                }
              />
              {inpaint && (
                <fieldset disabled={locked}>
                  <legend>
                    인페인팅 · {inpaint.width}×{inpaint.height}
                  </legend>
                  <button
                    type="button"
                    disabled={mismatchedInpaint}
                    onClick={editMask}
                  >
                    {state.draft.inpaintMask
                      ? '마스크 다시 편집'
                      : '마스크 그리기'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSceneImage('inpaintSource')}
                  >
                    인페인팅 해제
                  </button>
                  {mismatchedInpaint && (
                    <p>
                      원본에 맞춰 V3 Anime · {inpaint.width}×{inpaint.height}를
                      선택하세요.
                    </p>
                  )}
                </fieldset>
              )}
              {mismatchedVariation && variation && (
                <p role="status">
                  변형 원본에 맞춰 V5 · {variation.width}×{variation.height}를
                  선택하거나 이미지를 다시 선택하세요.
                </p>
              )}
              {canUndoMetadata && (
                <button
                  type="button"
                  disabled={locked}
                  data-testid="undo-metadata"
                  onClick={() => {
                    setSinglePlan(undefined);
                    setQueuePlan(undefined);
                    setState((previous) =>
                      previous.draft === metadataUndo.after
                        ? {
                            ...previous,
                            draft: metadataUndo.before,
                            selectedCharacter:
                              metadataUndo.characterId ??
                              previous.selectedCharacter,
                          }
                        : previous,
                    );
                    if (metadataUndo.characterId !== undefined)
                      setCharacterEpoch((previous) => previous + 1);
                    setMetadataUndo(undefined);
                  }}
                >
                  가져오기 되돌리기
                </button>
              )}
              <section className="connected-scene-prompts" aria-labelledby="scene-input-heading">
                <h3 id="scene-input-heading">씬 전체</h3>
                <div className="connected-metadata-entry">
                  {quickPresetSelect('main')}
                  <button
                    type="button"
                    disabled={locked}
                    data-testid="main-preset"
                    onClick={() => setLibraryRequest({ kind: 'main' })}
                  >
                    메인 프리셋{' '}
                    {
                      presets.filter((p) => !p.deleted && p.kind === 'main')
                        .length
                    }
                  </button>
                </div>
                {mainLabel && (
                  <div
                    className="preset-current"
                    data-testid="applied-main-preset"
                  >
                    <span>메인 · {mainLabel}</span>
                    {mainModified && <small>수정됨</small>}
                  </div>
                )}
                <PromptScopeTabs scope="씬 전체" model={modelId(state.draft)} active={promptTab} onChange={setPromptTab}
                  promptId="live-prompt" negativeId="live-negative"
                  hasNegative={!!state.draft.negativePrompt.trim()} />
                <label className="connected-sr-only" htmlFor="live-prompt">
                  씬 전체 프롬프트
                </label>
                <PromptField model={modelId(state.draft)}
                  id="live-prompt"
                  placeholder="프롬프트 (선택 사항)"
                  data-testid="live-prompt"
                  rows={11}
                  hidden={promptTab !== 'prompt'}
                  value={state.draft.prompt}
                  onChange={(e) => patch({ prompt: e.target.value })}
                />
                {state.draft.family === 'v5' && promptTab === 'prompt' && (
                  <label>
                    <input
                      type="checkbox"
                      data-testid="transparent-background"
                      checked={!!state.draft.transparentBackground}
                      onChange={(e) =>
                        patch({
                          transparentBackground: e.target.checked || undefined,
                        })
                      }
                    />
                    투명 배경
                  </label>
                )}
                {state.draft.family === 'v5' &&
                  state.draft.transparentBackground &&
                  (transparentBackgroundTags(state.draft.prompt).suppressed ||
                    transparentBackgroundTags(state.draft.negativePrompt)
                      .present) && (
                    <small role="status">
                      투명 배경 태그가 기본 입력에서 억제되거나 부정 프롬프트에
                      들어 있습니다. 원하는 효과에 맞게 입력을 확인하세요.
                    </small>
                  )}
                {state.draft.family === 'v5' &&
                  state.draft.transparentBackground &&
                  state.draft.img2img && (
                    <small>
                      불투명한 변형 원본을 사용하면 결과에 배경이 남을 수
                      있습니다.
                    </small>
                  )}
                <label className="connected-sr-only" htmlFor="live-negative">
                  씬 전체 UC (부정 프롬프트)
                </label>
                <PromptField model={modelId(state.draft)}
                  id="live-negative"
                  rows={11}
                  hidden={promptTab !== 'negative'}
                  value={state.draft.negativePrompt}
                  onChange={(e) => patch({ negativePrompt: e.target.value })}
                />
              </section>
              <ConnectedCharacters
                key={`${view.id ?? 'draft'}:${state.selectedSceneId}:${characterEpoch}`}
                draft={state.draft}
                onChange={patch}
                quickPreset={id => quickPresetSelect('character', id)}
                presetLabels={characterLabels}
                presetCount={
                  presets.filter((p) => !p.deleted && p.kind === 'character')
                    .length
                }
                onPreset={(characterId) =>
                  setLibraryRequest({ kind: 'character', characterId })
                }
              />
              <section
                className="connected-ai-settings"
                data-testid="ai-settings"
                aria-label="생성 설정"
              >
                <h3>생성 설정</h3>
                <div className="connected-settings-fields">
                  <label htmlFor="live-seed-mode">시드 방식</label>
                  <select
                    id="live-seed-mode"
                    value={state.draft.seedMode}
                    onChange={(e) =>
                      patch({ seedMode: e.target.value as 'random' | 'fixed' })
                    }
                  >
                    <option value="random">매번 무작위</option>
                    <option value="fixed">고정</option>
                  </select>
                  <label htmlFor="live-seed">고정 시드</label>
                  <input
                    id="live-seed"
                    disabled={state.draft.seedMode !== 'fixed'}
                    value={state.draft.seed}
                    onChange={(e) => patch({ seed: e.target.value })}
                  />
                  {(state.draft.family === 'v5' || state.draft.model) && (
                    <>
                      <label htmlFor="live-steps">스텝</label>
                      <input
                        id="live-steps"
                        disabled={medium}
                        type="number"
                        min="1"
                        max="50"
                        value={medium ? '14' : state.draft.steps}
                        onChange={(e) => patch({ steps: e.target.value })}
                      />
                      <label htmlFor="live-guidance">가이던스</label>
                      <input
                        id="live-guidance"
                        type="number"
                        min="0.1"
                        max="10"
                        step="0.1"
                        value={state.draft.guidance}
                        onChange={(e) => patch({ guidance: e.target.value })}
                      />
                      {state.draft.family !== 'v5' && (
                        <small>
                          V5 품질 태그·부정 프리셋은 이 모델에 적용되지
                          않습니다.
                        </small>
                      )}
                      <details
                        hidden={state.draft.family !== 'v5'}
                        className="connected-extra-settings"
                      >
                        <summary>품질·부정 설정</summary>
                        <div className="connected-settings-fields">
                          <label htmlFor="live-quality">품질 태그</label>
                          <select
                            id="live-quality"
                            value={state.draft.qualityTags ?? 'none'}
                            onChange={(e) =>
                              patch({
                                qualityTags: e.target
                                  .value as WorkspaceDraft['qualityTags'],
                              })
                            }
                          >
                            <option value="none">추가 안 함</option>
                            <option value="light">Light</option>
                            <option value="standard">Standard</option>
                          </select>
                          <label htmlFor="live-uc-preset">
                            부정 프롬프트 프리셋
                          </label>
                          <select
                            id="live-uc-preset"
                            disabled={medium}
                            value={
                              medium
                                ? 'heavy'
                                : (state.draft.ucPreset ?? 'none')
                            }
                            onChange={(e) =>
                              patch({
                                ucPreset: e.target
                                  .value as WorkspaceDraft['ucPreset'],
                              })
                            }
                          >
                            <option value="none">추가 안 함</option>
                            <option value="light">Light</option>
                            <option value="heavy">Heavy</option>
                            <option value="human">Human focus</option>
                            <option value="furry">Furry focus</option>
                          </select>
                          <p>
                            품질 태그는 프롬프트 뒤에, 부정 프리셋은 부정
                            프롬프트 앞에 추가합니다. 직접 같은 태그를 쓰셨다면
                            ‘추가 안 함’을 선택하세요.
                          </p>
                        </div>
                      </details>
                    </>
                  )}
                  <SamplingControls draft={state.draft} patch={patch} />
                </div>
              </section>
            </fieldset>
          </div>
        </section>
        <section className="connected-results" aria-label="프로젝트 PNG 결과">
          <header className="connected-canvas-heading">
            <span>{result ? '저장된 원본 PNG' : '미리보기'}</span>
            <div
              className="connected-canvas-actions"
              aria-label="선택 이미지 작업"
            >
              {pinnedImage && (
                <button
                  type="button"
                  data-testid="follow-latest-result"
                  title="컷을 직접 연 뒤 새로 도착한 결과를 봅니다."
                  onClick={() => setPinned(undefined)}
                >
                  최신 결과 따라가기
                  {newResultCount > 0 && ` (새 ${newResultCount}장)`}
                </button>
              )}
              {result && (
                <>
                  {!result.origin && (
                    <button
                      type="button"
                      data-testid="result-create-scene"
                      disabled={
                        locked || !imageURL || imageURL !== decodedURL ||
                        state.scenes.length >= PROJECT_LIMITS.scenes
                      }
                      title={
                        state.scenes.length >= PROJECT_LIMITS.scenes
                          ? `프로젝트에 씬이 ${PROJECT_LIMITS.scenes}개 있습니다. 씬을 정리하면 추가할 수 있습니다.`
                          : '현재 편집을 함께 저장합니다. 새 씬은 이 컷의 시드와 와일드카드 선택값을 사용합니다.'
                      }
                      onClick={async () => {
                        if (operation.current) return;
                        if (!(await project.createSceneFromResult(result.id))) return;
                        setSinglePlan(undefined);
                        setQueuePlan(undefined);
                        setSidebarOpen(false);
                        setMobilePane('input');
                        setMessage(project.getSnapshot().message);
                      }}
                    >
                      이 컷의 입력으로 새 씬
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="result-director-tools"
                    disabled={locked || !imageURL || decodedURL !== imageURL}
                    onClick={() => preview && setDirectorSource({ blob: preview.blob, sceneId: result.sceneId, sourceId: result.id })}
                  >
                    이미지 편집
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    data-testid="result-use-metadata"
                    onClick={() => reuseResultImage('metadata')}
                  >
                    설정 가져오기
                  </button>
                  <button
                    type="button"
                    disabled={locked || !imageURL || decodedURL !== imageURL}
                    data-testid="result-inpaint"
                    onClick={openResultMask}
                  >
                    부분 수정
                  </button>
                  <button
                    type="button"
                    disabled={locked || state.draft.family !== 'v5'}
                    data-testid="result-use-variation"
                    onClick={() => reuseResultImage('img2img')}
                  >
                    이 컷 변형
                  </button>
                  <button
                    type="button"
                    disabled={
                      locked ||
                      state.draft.family !== 'v5' ||
                      medium ||
                      referenceLimitReached
                    }
                    data-testid="result-use-reference"
                    onClick={() => reuseResultImage('reference')}
                  >
                    참조로
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    data-testid="trash-result"
                    aria-label="선택 이미지 휴지통으로"
                    onClick={() => setResultDeleted([result.id], true)}
                  >
                    휴지통으로
                  </button>
                </>
              )}
              {undoImageIds.length === 1 && (
                <button type="button" disabled={locked} data-testid="canvas-undo-trash"
                  onClick={() => setResultDeleted(undoImageIds, false)}>
                  1장 이동 되돌리기
                </button>
              )}
              <small>{images.length}장</small>
            </div>
          </header>
          <div className="connected-feedback">
            {singlePlan && (
              <section
                ref={singleConfirmation}
                tabIndex={-1}
                className="connected-confirm"
                aria-label="생성 사용량 확인"
                data-testid="high-steps-confirm"
              >
                <h3>사용량 확인</h3>
                {!runtimeOptions.offline && window.electron?.naiAuth && (
                  <ImageAnlasBalance key={singlePlan.ticket} client={window.electron.naiAuth} onOpenAuth={onOpenAuth} />
                )}
                {requiresAnlasWarning(singlePlan) && (
                  <p>{ANLAS_STEP_WARNING}</p>
                )}
                {singlePlan.img2img && (
                  <p>
                    이미지 변형 · 강도 {singlePlan.img2img.strength} · 노이즈{' '}
                    {singlePlan.img2img.noise}
                  </p>
                )}
                {singlePlan.reference && (
                  <p data-testid="single-reference-cost">
                    {referenceSummary(singlePlan.reference)} · 참조 추가분{' '}
                    {singlePlan.reference.count * REFERENCE_ANLAS} Anlas. 총
                    차감액은 생성 설정에 따라 달라집니다. 이 세션에서는 참조
                    장수별로 처음 한 번 확인합니다.
                  </p>
                )}
                <p>
                  {singlePlan.model} · {singlePlan.width}×{singlePlan.height} ·{' '}
                  {singlePlan.sampling && `${samplingLabel(singlePlan.sampling)} · `}
                  {singlePlan.steps}스텝 · 가이던스 {singlePlan.scale} · 시드{' '}
                  {singlePlan.seed}
                  {singlePlan.transparentBackground && ' · 투명 배경'}
                  {!!singlePlan.characters &&
                    ` · 캐릭터 ${singlePlan.characters}명 · 자동 배치`}
                </p>
                <button
                  type="button"
                  data-testid="send-high-steps"
                  onClick={confirmHighSteps}
                >
                  확인하고 생성
                </button>
                <button
                  type="button"
                  data-testid="cancel-high-steps"
                  onClick={cancel}
                >
                  취소·설정 변경
                </button>
              </section>
            )}
            {queuePlan && (
              <section
                ref={queueConfirmation}
                tabIndex={-1}
                className="connected-confirm"
                aria-label="대기열 실행 전 확인"
                data-testid="queue-confirm"
              >
                <h3>
                  총 {queuePlan.total}회 요청 · 이미지 {queuePlan.total}장 ·
                  간격 {queuePlan.intervalSeconds}초
                </h3>
                {!runtimeOptions.offline && window.electron?.naiAuth && (
                  <ImageAnlasBalance key={queuePlan.ticket} client={window.electron.naiAuth} onOpenAuth={onOpenAuth} />
                )}
                {queuePlan.settings.map((settings) => (
                  <p key={JSON.stringify(settings)}>
                    {settings.model} · {settings.width}×{settings.height} ·{' '}
                    {settings.steps}스텝 · 가이던스 {settings.scale}
                    {settings.sampling && ` · ${samplingLabel(settings.sampling)}`}
                    {settings.img2img &&
                      ` · 변형 강도 ${settings.img2img.strength} · 노이즈 ${settings.img2img.noise}`}
                    {settings.reference &&
                      ` · ${referenceSummary(settings.reference)}`}
                    {settings.transparentBackground && ' · 투명 배경'}
                    {!!settings.characters &&
                      ` · 캐릭터 ${settings.characters}명 · 자동 배치`}
                  </p>
                ))}
                {queuePlan.settings.some((settings) => settings.reference) && (
                  <p data-testid="queue-reference-cost">
                    이번 예약의 참조 추가분{' '}
                    {queuePlan.items.reduce(
                      (sum, item) =>
                        sum +
                        (item.settings?.reference?.count ?? 0) *
                          REFERENCE_ANLAS,
                      0,
                    )}{' '}
                    Anlas. {REFERENCE_COST_NOTICE}
                  </p>
                )}
                {queuePlan.repeatsFixedSeed && (
                  <p>
                    고정 시드로 반복하는 씬은 조각·와일드카드도 매번 같은 선택을
                    사용합니다.
                  </p>
                )}
                {queuePlan.settings.some(requiresAnlasWarning) && (
                  <p data-testid="queue-anlas-warning">{ANLAS_STEP_WARNING}</p>
                )}
                <p>
                  아래 씬과 시드로 실행합니다. 비용·Opus 사용량은 설정에 따라
                  달라집니다. 저장 결과는 새 앱에서 읽을 수 있는 형식으로
                  보관합니다.
                </p>
                <ol>
                  {queuePlan.items.map((item) => (
                    <li key={item.id}>
                      {item.sceneName} · {queueItemLabel(item)} · 시드 {item.seed}
                      {item.settings?.img2img &&
                        ` · I2I 강도 ${item.settings.img2img.strength}`}
                      {!!item.settings?.characters &&
                        ` · 캐릭터 ${item.settings.characters}명`}
                    </li>
                  ))}
                </ol>
                <button
                  type="button"
                  data-testid="send-live-queue"
                  onClick={() => void runQueue()}
                >
                  확인한 {queuePlan.total}회 실행
                </button>
                <p>예약을 변경해도 미전송 목록은 남습니다. 새 예약을 검토하면 새 목록으로 바뀝니다.</p>
                <button type="button" onClick={cancel}>
                  취소·예약 변경
                </button>
              </section>
            )}
            {interruption && (
              <section role="alert">
                <p>
                  {interruption} 재시작 후 자동으로 재전송한 요청은 없습니다.
                  이전 요청이 처리됐을 수 있습니다. 같은 컷을 다시 생성하면
                  Anlas가 추가로 들 수 있으니 잔액을 확인한 뒤 결정하세요.
                </p>
                <button
                  type="button"
                  disabled={!!phase || active}
                  onClick={async () => {
                    try {
                      unwrap(await client.discardPending());
                      setInterruption(undefined);
                    } catch (error) {
                      setMessage(generationMessage(error, sceneNames.current));
                    }
                  }}
                >
                  이전 요청 기록 지우기
                </button>
              </section>
            )}
            {pending && (
              <section role="alert">
                <p>
                  저장하지 못한 이미지가 있습니다. 창을 닫기 전에 저장해 주세요.
                </p>
                <button
                  type="button"
                  data-testid="retry-result-save"
                  disabled={!!phase || active}
                  onClick={() => retryResult()}
                >
                  이미지 다시 저장
                </button>
                <button
                  type="button"
                  data-testid="save-result-new-project"
                  disabled={!!phase || active}
                  onClick={() => retryResult(true)}
                >
                  새 프로젝트에 저장
                </button>
                {storageStopped && (
                  <button
                    type="button"
                    disabled={!!phase || active}
                    onClick={async () => {
                      try {
                        const restarted = await projects.restartStorage();
                        if (!restarted.ok) throw restarted;
                        setStorageStopped(false);
                        setMessage('이미지 저장을 다시 선택해 주세요.');
                      } catch {
                        setMessage(
                          '저장 기능을 복구하지 못했습니다. PNG는 아직 메모리에 있습니다.',
                        );
                      }
                    }}
                  >
                    저장 기능 다시 시작
                  </button>
                )}
                <label htmlFor="discard-pending-result">
                  <input
                    id="discard-pending-result"
                    type="checkbox"
                    checked={discardConfirmed}
                    onChange={(e) => setDiscardConfirmed(e.target.checked)}
                  />
                  저장하지 않은 이미지를 버립니다.
                </label>
                <button
                  type="button"
                  disabled={!!phase || active || !discardConfirmed}
                  onClick={async () => {
                    try {
                      generationEpoch.current += 1;
                      unwrap(await client.discardPending());
                      setPending(false);
                      setMessage('');
                    } catch (error) {
                      setMessage(generationMessage(error, sceneNames.current));
                    } finally {
                      generationEpoch.current += 1;
                    }
                  }}
                >
                  미저장 결과 버리기
                </button>
              </section>
            )}
          </div>
          <div className="connected-canvas">
            {imageURL ? (
              <img
                className="connected-image"
                ref={resultImage}
                data-transparent={
                  !!result &&
                  !result.origin &&
                  result.draft.family === 'v5' &&
                  !!result.draft.transparentBackground
                }
                data-testid="generated-png"
                src={imageURL}
                onLoad={() => setDecodedURL(imageURL)}
                alt="프로젝트에 저장된 NovelAI 생성 결과"
                onError={() =>
                  setMessage(
                    '원본 PNG는 보관됐지만 화면에서 해석하지 못했습니다. 자동으로 다시 생성하지 않습니다.',
                  )
                }
              />
            ) : (
              <div className="connected-empty">
                <strong>다음 장면을 만들어 보세요</strong>
                <span>
                  왼쪽에서 생성 설정을 고르세요.
                  <br />
                  생성한 이미지는 아래 결과 목록에서 다시 볼 수 있습니다.
                  <br />
                  이미지를 끌어놓으면 입력 정보를 가져올 수 있습니다.
                </span>
              </div>
            )}
          </div>
          {result && (
            <div className="canvas-review-footer">
              <div
                ref={setCanvasHost}
                className="connected-canvas-actions"
              />
              <p
                className="connected-image-caption"
                data-testid="generated-seed"
              >
                {result.origin
                  ? result.origin === 'edited' ? `${resultLabel(result)} · ${editSourceLabel}` : `V3 선별 · ${result.sourceScene} · ${result.filename}`
                  : `${MODELS[modelId(result.draft)]} · 시드 ${result.seed}`}
                {!result.origin &&
                  result.draft.family === 'v5' &&
                  result.draft.transparentBackground &&
                  ' · 투명 배경 요청'}
              </p>
            </div>
          )}
            <details className="workspace-results-tray" open>
            <summary className="connected-history-heading">
              <strong>결과 목록</strong>
              <span>
                {images.length}
                {view.trashedImages.length > 0 &&
                  ` · 휴지통 ${view.trashedImages.length}`}
                {images.length + view.trashedImages.length >=
                  PROJECT_LIMITS.results - 10 && ` / ${PROJECT_LIMITS.results}`}
                {view.remainingBytes <= 40 * 1024 * 1024 &&
                  ` · 보관 여유 ${Math.floor(view.remainingBytes / (1024 * 1024))} MiB (총 ${(PROJECT_LIMITS.totalPNGBytes / (1024 * 1024)).toLocaleString('ko-KR')} MiB)`}
                {view.remainingBytes < 32 * 1024 * 1024 && ' · 새 생성에 32 MiB 필요'}
              </span>
            </summary>
            {undoImageIds.length > 0 && (
              <div className="result-list-actions">
                <button type="button" disabled={locked} data-testid="undo-result-trash"
                  onClick={() => setResultDeleted(undoImageIds, false)}>
                  {undoImageIds.length}장 이동 되돌리기
                </button>
              </div>
            )}
            <div className="workspace-result-scroll">
              <ConnectedImageHistory
                exportNameSource={view.exportNameSource}
                trashButton={
                  <button
                    type="button"
                    disabled={locked}
                    className="gallery-trash"
                    data-testid="open-result-trash"
                    onClick={() => {
                      setMessage('');
                      setTrashReport(undefined);
                      setResultTrashOpen(true);
                    }}
                  >
                    휴지통 {view.trashedImages.length}
                  </button>
                }
                onRemove={id => setResultDeleted([id], 'remove')}
                onBatch={(ids) => setResultDeleted(ids, true)}
                batchLocked={locked}
                onConvertPicks={setConversionIds}
                key={view.id}
                recipeBase={{ label: selectedSceneLabel, draft: recipeBase.draft }}
                presets={presets}
                onDraft={locked ? undefined : draft => copyRecipe.current?.(draft)}
                queueSceneIds={availableSceneIds}
                onPrepareMissing={
                  locked ||
                  interruption ||
                  runtimeOptions.offline ||
                  !intervalValid
                    ? undefined
                    : (ids) => void prepareQueue(false, ids)
                }
                projects={projects}
                revision={view.revision}
                scenes={state.scenes}
                client={client}
                projectId={view.id}
                images={images}
                selected={selected}
                canvasHost={canvasHost}
                reviewControls={reviewControls}
                canvasReady={!!imageURL && decodedURL === imageURL}
                selectedURL={imageURL}
                onSelect={showResult}
              />
            </div>
          </details>
        </section>
        <aside
          id="connected-sidebar"
          className={`connected-sidebar ${sidebarOpen ? 'is-open' : ''}`}
          aria-label="생성 자동화"
        >
          <div className="connected-sidebar-heading">
            <strong>자동화</strong>
            <button
              type="button"
              className="connected-sidebar-toggle"
              aria-label="자동화 패널 닫기"
              onClick={() => setSidebarOpen(false)}
            >
              닫기
            </button>
          </div>
          <div
            className="connected-sidebar-scroll"
            data-testid="sidebar-scroll"
          >
            <SceneRecipePanel
              browserControls={recipeBrowser}
              key={`${view.inputEpoch}:${view.restoredLibraryEpoch}`}
              manage={recipeHost}
              onManage={() => setLibraryRequest({ tab: 'recipes', kind: 'main' })}
              draftReceiver={copyRecipe}
              usageReader={recipeUses}
              presets={presets}
              base={recipeBase}
              baseLabel={selectedSceneLabel}
              repeats={repeats}
              offline={runtimeOptions.offline}
              vibeOpen={vibeOpen}
              onVibeClose={() => setVibeOpen(false)}
              onSettings={onOpenAuth}
              onReveal={() => {
                setSidebarOpen(true);
                setMobilePane('result');
              }}
              onRepeats={editRepeats}
              sources={recipeSources}
              disabled={locked}
              canPrepare={
                !interruption && !runtimeOptions.offline && intervalValid
              }
              onCreate={(scenes) => {
                const existing = project.content().scenes;
                const { ids, additions } = matchRecipeScenes(existing, scenes);
                if (existing.length + additions.length > PROJECT_LIMITS.scenes)
                  throw Error('프로젝트에 조합을 담을 씬 자리가 부족합니다.');
                flushSync(() => {
                  setState((old) => ({
                    ...old,
                    scenes: [...existing, ...additions],
                  }));
                  setSceneIds(ids);
                });
                void prepareQueue(false, ids);
              }}
            />
            <ConnectedQueueControls
              aiStarted={!!queue && queue.id === aiStartedQueueId && queue.projectId === view.id}
              reviewing={!!queuePlan && queuePlan.queueId === queue?.id}
              offline={runtimeOptions.offline}
              scenes={state.scenes}
              selected={availableSceneIds}
              repeats={repeats}
              intervalText={intervalText}
              onIntervalChange={(value) => {
                setIntervalText(value);
                setQueuePlan(undefined);
                if (value.trim() && isQueueInterval(Number(value)))
                  localStorage.setItem('workspace.queueIntervalSeconds', value);
              }}
              queue={queue?.projectId === view.id ? queue : undefined}
              disabled={locked}
              canPrepare={
                !interruption && !runtimeOptions.offline && intervalValid
              }
              running={!!queue?.running}
              canResume={
                queue?.projectId === view.id &&
                !!queue?.items.some((item) => item.status === 'pending')
              }
              onSelection={(ids) => {
                setSceneIds(ids);
                setQueuePlan(undefined);
              }}
              onRepeats={editRepeats}
              onPrepare={() => prepareQueue()}
              onResume={() => prepareQueue(true)}
              onStop={cancel}
              onClear={async () => {
                generationEpoch.current += 1;
                try {
                  unwrap(await client.clearQueue());
                  setQueue(undefined);
                  setQueuePlan(undefined);
                } catch (error) {
                  setMessage(generationMessage(error, sceneNames.current));
                } finally {
                  generationEpoch.current += 1;
                }
              }}
              conflict={conflict}
              onExclude={excludeConflict}
              hasResult={(id) => images.some((image) => image.id === id)}
              onResult={(id) => {
                flushSync(() => showResult(id));
                reviewControls.current?.focus({ preventScroll: true });
              }}
            />
            <WildcardShots
              key={state.selectedSceneId}
              draft={state.draft}
              disabled={locked}
              canPrepare={!interruption && !runtimeOptions.offline && intervalValid}
              onChange={() => setQueuePlan(undefined)}
              onManage={() => setLibraryRequest({ tab: 'wildcards', kind: 'main' })}
              onPrepare={(sweep, count) => void prepareQueue(false, [state.selectedSceneId], { sweep, count })}
            />
          </div>
        </aside>
      </main>
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg"
        hidden
        aria-label="가져올 이미지"
        data-testid="metadata-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) receiveImage(file);
        }}
      />
      {maskImages && (
        <WorkspaceMaskEditor
          allowEmpty={false}
          images={maskImages}
          onClose={() => setMaskImages(undefined)}
          onSave={async (file, prompt) => maskImages.result
            ? prepare({ imageId: maskImages.result.imageId, mask: new Uint8Array(await file.arrayBuffer()), prompt }, maskImages.result.sceneId)
            : !!(await attachImage(file, 'inpaintMask'))}
        />
      )}
      {imageChoice && (
        <WorkspaceImageChoice
          file={imageChoice}
          onDirectorTools={() => {
            setDirectorSource({ blob: imageChoice, sceneId: state.selectedSceneId });
            setImageChoice(undefined);
          }}
          canInpaint={canInpaint}
          onInpaint={() => {
            setImageChoice(undefined);
            void attachImage(imageChoice, 'inpaintSource');
          }}
          canReference={state.draft.family === 'v5' && !medium}
          referenceLimitReached={referenceLimitReached}
          canVariation={state.draft.family === 'v5'}
          onClose={() => setImageChoice(undefined)}
          onMetadata={() => {
            setImageChoice(undefined);
            setImportFile(imageChoice);
          }}
          onVariation={() => {
            setImageChoice(undefined);
            void attachImage(imageChoice, 'img2img');
          }}
          onReference={() => {
            const file = imageChoice;
            setImageChoice(undefined);
            void attachImage(file, 'reference');
          }}
        />
      )}
      {directorSource && (
        <DirectorTools
          source={directorSource.blob}
          sourceId={directorSource.sourceId}
          sceneName={state.scenes.find(s => s.id === directorSource.sceneId)?.name ?? '원본 컷의 씬'}
          onSave={async (tool, sourceId, cuts) => {
            const saved = await project.addEditedCuts(directorSource.sceneId, sourceId, tool, cuts);
            if (!saved) throw Error(project.getSnapshot().message);
          }}
          offline={runtimeOptions.offline}
          onClose={() => setDirectorSource(undefined)}
          onUse={(file) => {
            setDirectorSource(undefined);
            receiveImage(file);
          }}
        />
      )}
      <PNGMetadataImport
        key={`${view.id ?? 'draft'}:${state.selectedSceneId}`}
        file={importFile}
        draft={state.draft}
        locked={locked}
        onClose={() => setImportFile(undefined)}
        onApply={(draft, characters) => {
          if (locked) return;
          setMetadataUndo({
            before: state.draft,
            after: draft,
            characterId: characters ? state.selectedCharacter : undefined,
            sceneId: state.selectedSceneId,
            epoch: view.inputEpoch,
          });
          setSinglePlan(undefined);
          setQueuePlan(undefined);
          setState((previous) => ({
            ...previous,
            draft,
            selectedCharacter: characters
              ? (draft.characters[0]?.id ?? '')
              : previous.selectedCharacter,
          }));
          if (characters) setCharacterEpoch((previous) => previous + 1);
          setMessage('');
        }}
      />
      {libraryRequest && (
        <WorkspaceManager
          tab={libraryRequest.tab ?? 'presets'}
          onTab={(tab) =>
            leaveManager(() => setLibraryRequest({ ...libraryRequest, tab }))
          }
          onClose={() => leaveManager(() => setLibraryRequest(undefined))}
        >
          {libraryRequest.tab === 'browse' ? (
            <LibraryBrowser client={window.electron.promptLibrary} onLibrary={acceptLibrary}
              onBusy={setLibraryBlocking} onRecipes={items => recipeBrowser.current?.refresh(items)}
              onOpenPreset={p => setLibraryRequest({ ...libraryRequest, tab: 'presets', kind: p.kind, initialId: p.id })}
              onOpenRecipe={(items, index) => {
                recipeBrowser.current?.open(items, index);
                setLibraryRequest({ ...libraryRequest, tab: 'recipes' });
              }} />
          ) : libraryRequest.tab === 'recipes' ? (
            <div ref={setRecipeHost} />
          ) : libraryRequest.tab === 'wildcards' ? (
            <PromptPiecePanel
              key={`${view.inputEpoch}:${state.selectedSceneId}`}
              sceneLabel={selectedSceneLabel}
              pieces={state.draft.pieces ?? []}
              draft={state.draft}
              recipeUses={(key) => recipeUses.current?.(key) ?? []}
              disabled={locked}
              onChange={(pieces) => patch({ pieces })}
              onInsert={(piece) => {
                const key =
                  promptTab === 'negative' ? 'negativePrompt' : 'prompt';
                patch({
                  [key]: [state.draft[key], piece].filter(Boolean).join(', '),
                });
              }}
            />
          ) : (
            <PromptLibrary
              key={`${view.id ?? 'draft'}:${state.selectedSceneId}:${view.restoredLibraryEpoch}`}
              client={window.electron.promptLibrary}
              draft={state.draft}
              kind={libraryRequest.kind}
              characterId={libraryRequest.characterId}
              locked={locked}
              onGuard={(blocked) => {
                setLibraryBlocking(blocked);
                onBusyChange(busy || blocked || converterBusy);
              }}
              leaveRef={presetLeave}
              initialId={libraryRequest.initialId}
              onLibraryChange={acceptLibrary}
              onApply={applyPresetDraft}
            />
          )}
        </WorkspaceManager>
      )}
      {resultTrashOpen && (
        <WorkspaceResultTrash
          client={client}
          projectId={view.id}
          error={message}
          revision={view.revision}
          report={trashReport}
          onEmpty={emptyResultTrash}
          images={view.trashedImages}
          locked={locked}
          onBatchRestore={(ids) => setResultDeleted(ids, false)}
          onRestore={(id) => setResultDeleted([id], false)}
          onClose={() => {
            setResultTrashOpen(false);
            setMessage('');
          }}
        />
      )}
      <footer className="connected-action-dock" data-testid="generation-dock">
        <p role="status" data-testid="generation-status">
          {phase === 'run' || phase === 'queue-run' ? '' : message}
        </p>
        {capacity && !pending && (
          <button
            type="button"
            data-testid="generation-capacity-copy"
            disabled={locked}
            onClick={() => project.copy(true)}
          >
            입력만 새 프로젝트로
          </button>
        )}
        {(phase === 'run' || phase === 'queue-run') && (
          <button
            type="button"
            className="connected-stop"
            data-testid="cancel-generation"
            onClick={cancel}
          >
            중지 · 현재 요청 취소
          </button>
        )}
        <button
          type="button"
          className="pw-generate"
          data-testid="prepare-generation"
          disabled={
            locked ||
            !!interruption ||
            runtimeOptions.offline ||
            characterOverflow ||
            mismatchedVariation ||
            mismatchedInpaint ||
            (!!inpaint && !state.draft.inpaintMask)
          }
          onClick={() => prepare()}
        >
          {generateLabel}
          {state.draft.reference && (
            <span
              className="connected-cost-badge"
              data-testid="reference-cost-badge"
            >
              참조 +
              {(1 + (state.draft.additionalReferences?.length ?? 0)) *
                REFERENCE_ANLAS}{' '}
              Anlas
            </span>
          )}
        </button>
        <small>
          {phase === 'run' || phase === 'queue-run'
            ? '진행 중'
            : '현재 씬 · 1장'}
        </small>
      </footer>
    </div>
  );
}
