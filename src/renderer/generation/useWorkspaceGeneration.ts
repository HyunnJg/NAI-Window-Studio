import { tx } from '../../interfaceLanguage';
import { useEffect, useState, useRef, Dispatch, SetStateAction } from 'react';
import { DEFAULT_QUEUE_INTERVAL, isQueueInterval } from '../../workspaceGeneration';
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
  WildcardSweep,
} from '../../workspaceGeneration';
import { PROJECT_LIMITS, isProjectCapacityCode } from '../../workspaceProject';
import type { ProjectCapacityCode } from '../../workspaceProject';
import { ProjectController, projectErrorMessage } from '../projects/projectController';
import type { WorkspaceState } from '../preview/workspaceDraft';
import type { MaskImages } from '../componenets/WorkspaceMaskEditor';
import needsSingleUsageConfirmation from './workspaceUx';
import {
  generationMessage,
  availableQueueSceneIds,
  queueCompletionMessage,
  queueOutcome,
} from './generationPresentation';
import type { ProjectView } from '../projects/projectController';

export function unwrap<T>(reply: GenerationReply<T>): T {
  if (!reply.ok) throw reply;
  return reply.value;
}
// Approval is scoped to the per-output reference count within this renderer session.
const acknowledgedReferenceCounts = new Set<number>();

type GenerationContext = {
  client: GenerationClient;
  project: ProjectController;
  view: ProjectView;
  state: WorkspaceState;
  operation: React.MutableRefObject<boolean>;
  maskImages?: MaskImages;
  setMaskImages: Dispatch<SetStateAction<MaskImages | undefined>>;
  onGenerated: () => void;
  onEdit: () => void;
};

export function useWorkspaceGeneration({
  client, project, view, state, operation, maskImages, setMaskImages, onGenerated, onEdit,
}: GenerationContext) {
  const generationEpoch = useRef(0);
  const runningTicket = useRef<string>();
  const stopSent = useRef<string>();
  const [stopping,setStopping] = useState(false);
  const releaseRun = () => {
    runningTicket.current = undefined;
    stopSent.current = undefined;
    setStopping(false);
  };
  const [phase, setPhase] = useState('');
  const [singlePlan, setSinglePlan] = useState<GenerationPlan & { resumeMask?: MaskImages }>();
  const [queuePlan, setQueuePlan] = useState<GenerationQueuePlan>();
  const [queue, setQueue] = useState<GenerationQueueState>();
  const [aiStartedQueueId, setAiStartedQueueId] = useState<string>();
  const [retakeId,setRetakeId] = useState<string>();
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
            tx('생성 상태를 확인하지 못했습니다. 요청을 다시 보내지 말고 앱 상태를 확인하세요.'),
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
  const accept = (value: GeneratedProject, asNewProject = false) => {
    project.acceptGenerated(value.snapshot, asNewProject);
    onGenerated();
    setPending(false);
    setMessage(tx('완료'));
  };
  const prepare = async (edit?: ResultInpaint, sceneId = state.selectedSceneId) => {
    if (operation.current) return false;
    if (edit) onEdit();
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
      runningTicket.current = prepared.ticket;
      accept(unwrap(await client.run(prepared.ticket, true)));
      if (stopSent.current === prepared.ticket) setMessage(tx('중단보다 먼저 완료'));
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
      releaseRun();
      setPhase((previous) => (previous === 'single-confirm' ? previous : ''));
    }
  };
  const confirmHighSteps = async () => {
    if (operation.current || stopSent.current || !singlePlan) return;
    const { ticket } = singlePlan;
    operation.current = true;
    generationEpoch.current += 1;
    setSinglePlan(undefined);
    setMessage('');
    setPhase('run');
    if (singlePlan.reference)
      acknowledgedReferenceCounts.add(singlePlan.reference.count);
    try {
      runningTicket.current = ticket;
      accept(unwrap(await client.run(ticket, true)));
      if (stopSent.current === ticket) setMessage(tx('중단보다 먼저 완료'));
    } catch (error) {
      showGenerationFailure(error);
      setPending(!!(error as GenerationFailure).pendingResult);
      setStorageStopped(
        (error as GenerationFailure).projectCode === 'PROJECT_SERVICE_STOPPED',
      );
    } finally {
      releaseRun();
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
          tx('‘{0}’ 프로젝트에 복구한 결과를 저장했습니다.', result.snapshot.project.name),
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
  const requestStop = async (ticket:string) => {
    const epoch = generationEpoch.current;
    if (stopSent.current || (runningTicket.current && runningTicket.current !== ticket)) return false;
    stopSent.current = ticket;
    setStopping(true);
    try {
      const reply = await client.cancel(ticket);
      // A withdrawn or expired plan can still be dismissed, but never stop a different run.
      if (!reply.ok && (reply.code !== 'CONFIRMATION_EXPIRED' || runningTicket.current ||
          (queuePlan?.ticket !== ticket && singlePlan?.ticket !== ticket))) unwrap(reply);
      if (generationEpoch.current !== epoch) {
        if (stopSent.current === ticket) { stopSent.current = undefined; setStopping(false); }
        return true;
      }
      if (runningTicket.current) return true; // The original invocation owns the terminal result.
      if (phase === 'single-confirm' && singlePlan?.resumeMask)
        setMaskImages(singlePlan.resumeMask);
      setSinglePlan(previous => previous?.ticket === ticket ? undefined : previous);
      setQueuePlan(previous => previous?.ticket === ticket ? undefined : previous);
      setPhase(previous => previous === 'confirm' || previous === 'single-confirm' ? '' : previous);
      setMessage(tx('전송 전 취소'));
      releaseRun();
      return true;
    } catch (error) {
      if (stopSent.current === ticket) {
        stopSent.current = undefined;
        setStopping(false);
        if (generationEpoch.current !== epoch) return false;
        if (!runningTicket.current) showGenerationFailure(error);
        else setMessage(tx('중단 요청 결과를 작업실에서 확인하세요.'));
      }
      return false;
    }
  };
  const cancel = () => {
    const ticket = runningTicket.current ?? singlePlan?.ticket ?? queuePlan?.ticket;
    if (ticket) void requestStop(ticket);
  };
  const acceptQueue = (value: GenerationQueueStatus, retryId?: string) => {
    setActive(false);
    setQueue(value.queue);
    if (
      value.latest &&
      value.latest.snapshot.project.id === project.getSnapshot().id
    ) {
      project.acceptGenerated(value.latest.snapshot);
    }
    const outcome = queueOutcome(value.queue, value.retryFailure);
    const { error } = outcome;
    setPending(outcome.pending);
    setStorageStopped(outcome.storageStopped);
    if (error) {
      showGenerationFailure(error);
    } else setMessage(queueCompletionMessage(value.queue, !!stopSent.current, retryId));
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
    failedId?:string,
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
              failedId,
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
    if (operation.current || stopSent.current || !queuePlan) return;
    operation.current = true;
    setAiStartedQueueId(fromAi ? queuePlan.queueId : undefined);
    generationEpoch.current += 1;
    setPhase('queue-run');
    setMessage('');
    const { ticket, items } = queuePlan;
    runningTicket.current = ticket;
    const scope = [...new Set(items.map((item) => item.sceneId))];
    if (view.id && !queuePlan.retry) {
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
      acceptQueue(unwrap(await client.runQueue(ticket, true)), queuePlan.retry && items[0].id);
    } catch (error) {
      showGenerationFailure(error);
    } finally {
      releaseRun();
      operation.current = false;
      generationEpoch.current += 1;
      setPhase('');
    }
  };
  const currentFailure = queueOutcome(queue).error;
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
              ?.name ?? tx('예약 씬'),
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

  const clearQueue = async () => {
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
  };
  const editInterval = (value: string) => {
    setIntervalText(value);
    setQueuePlan(undefined);
    if (value.trim() && isQueueInterval(Number(value)))
      localStorage.setItem('workspace.queueIntervalSeconds', value);
  };
  const selectScenes = (ids: string[]) => {
    setSceneIds(ids);
    setQueuePlan(undefined);
  };
  return {
    generationEpoch, phase, setPhase, singlePlan, setSinglePlan, queuePlan, setQueuePlan,
    stopping, queue, aiStartedQueueId, retakeId, setRetakeId, setSceneIds, repeats,
    intervalText, intervalValid, availableSceneIds, sceneNames, discardConfirmed,
    setDiscardConfirmed, interruption, setInterruption, pending, setPending, storageStopped,
    setStorageStopped, active, setMessage, capacity, message, prepare,
    confirmHighSteps, retryResult, requestStop, cancel, editRepeats, prepareQueue, runQueue,
    conflict, excludeConflict, clearQueue, editInterval, selectScenes, stopSent,
  };
}

export type WorkspaceGenerationControls = ReturnType<typeof useWorkspaceGeneration>;
