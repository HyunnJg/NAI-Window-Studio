import { setTimeout as wait } from 'node:timers/promises';
import { createHash } from 'crypto';
import { isDeepStrictEqual } from 'util';
import { ProjectError } from '../../workspaceProject';
import type { ProjectContent } from '../../workspaceProject';
import type { WorkspaceScene } from '../../renderer/preview/workspaceDraft';
import type { bindBasicGeneration } from './workspaceBinding';
import type { CandidateIndex } from '../../workspacePromptPieces';
import { GenerationError, generationFailure } from './generationRequest';
import type { Reservation, Options } from './generationRequest';
import type { GenerationExecution } from './generationExecution';

export function checkQueuedInputs(q: Reservation, current: ProjectContent, retryId?:string) {
  q.tasks.forEach((task, index) => {
    if (retryId && q.state.items[index].id !== retryId) return;
    const { status } = q.state.items[index];
    if (status !== 'pending' && status !== 'preparing') return;
    const scene = current.scenes.find(
      (value) => value.id === task.input.sceneId,
    );
    if (!scene || !isDeepStrictEqual(scene.draft, task.sourceDraft))
      throw new GenerationError(
        'QUEUE_INPUT_CHANGED',
        false,
        undefined,
        undefined,
        undefined,
        task.input.sceneId,
      );
  });
}

// Re-read each selected scene immediately before binding. A stop never replays a send.
/* eslint-disable no-await-in-loop, no-continue -- Approved requests run serially. */
export async function runQueueItems(
  q: Reservation,
  retryId: string | undefined,
  controller: AbortController,
  store: Options['store'],
  execution: GenerationExecution,
  bind: (id: string, scene: WorkspaceScene, chooseSeed: () => number, candidate?: CandidateIndex) =>
    Promise<ReturnType<typeof bindBasicGeneration>>,
) {
  for (let index = 0; index < q.tasks.length; index += 1) {
    const item = q.state.items[index];
    if (retryId && item.id !== retryId) continue;
    if (item.status !== 'pending') continue;
    if (q.state.stopped || controller.signal.aborted) break;
    if (execution.lastRequestFinished !== undefined) {
      const remaining =
        execution.lastRequestFinished +
        q.state.intervalSeconds * 1000 -
        performance.now();
      if (remaining > 0) {
        q.state.nextRequestAt = Date.now() + remaining;
        try {
          await wait(remaining, undefined, { signal: controller.signal });
        } catch (error) {
          if (!controller.signal.aborted) throw error;
        } finally {
          delete q.state.nextRequestAt;
        }
        if (controller.signal.aborted) break;
      }
    }
    item.status = 'preparing';
    delete item.error;
    try {
      const current = await store.readManifest(
        q.state.projectId,
      );
      checkQueuedInputs(q, current.project, retryId);
      if (q.state.stopped || controller.signal.aborted) {
        item.status = 'pending';
        break;
      }
      const task = { ...q.tasks[index], revision: current.revision };
      const scene = current.project.scenes.find(
        (s) => s.id === item.sceneId,
      )!;
      const { request } = await bind(
        task.id,
        scene,
        () => task.input.seed,
        task.candidate,
      );
      const body = Buffer.from(JSON.stringify(request));
      if (
        createHash('sha256').update(body).digest('hex') !==
        task.input.binding?.requestHash
      )
        throw new ProjectError('PROJECT_CONFLICT');
      await execution.execute({ ...task, body }, controller, item);
      // Response retention/storage is completed even if a stop arrived after the server returned.
      if (q.state.stopped || controller.signal.aborted) break;
    } catch (error) {
      const failure = generationFailure(error);
      if (
        item.status === 'preparing' &&
        !failure.mayHaveReachedServer &&
        !execution.hasPending
      ) {
        item.status = 'pending';
        item.error = failure; // It was never handed to sendImage. Continuation still requires a new approval.
      } else {
        item.status = execution.hasPending ? 'result-pending' : 'failed';
        item.error = failure;
      }
      q.state.stoppedItemId = item.id;
      q.state.stopped = true;
      break; // Never retry a failed/ambiguous send or skip forward automatically.
    }
  }
}
