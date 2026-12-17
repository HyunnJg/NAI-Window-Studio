import { randomUUID } from 'crypto';
import { ProjectError } from '../../workspaceProject';
import type { GeneratedProject, GenerationQueueState } from '../../workspaceGeneration';
import { NaiError } from './errors';
import type { RequestRecord } from './generationJournal';
import { GenerationError } from './generationRequest';
import type { Prepared, Options } from './generationRequest';
import type { GenerationRecovery } from './generationRecovery';

// The only path to the sender for both single shots and queued items.
export class GenerationExecution {
  private finishedAt?: number;

  constructor(
    private readonly options: Options,
    private readonly recovery: GenerationRecovery,
  ) {}

  get lastRequestFinished() { return this.finishedAt; }
  get hasPending() { return this.recovery.hasPending; }

  private online() {
    if (this.options.offline()) throw new GenerationError('OFFLINE');
  }

  // Single and repeated generation share the same preflight, transport, pending and persistence path.
  async execute(
    p: Prepared,
    controller: AbortController,
    item?: GenerationQueueState['items'][number],
  ): Promise<GeneratedProject> {
    let transportStarted = false;
    try {
      const current = await this.options.store.generationSnapshot(
        p.id,
        p.revision,
        p.input,
      );
      if (current.revision !== p.revision)
        throw new ProjectError('PROJECT_CONFLICT');
      this.online();
      if (controller.signal.aborted) throw new GenerationError('CANCELLED');
      if (item) item.status = 'running';
      const record: RequestRecord = {
        content: {
          name: current.project.name,
          selectedSceneId: p.input.sceneId,
          scenes: current.project.scenes,
        },
        imageId: randomUUID(),
        id: p.id,
        revision: p.revision,
        input: p.input,
      };
      try {
        this.options.journal?.write(record);
      } catch {
        throw new ProjectError('PROJECT_IO');
      }
      transportStarted = true;
      let bytes: Uint8Array;
      try {
        bytes = await this.options.sendImage(p.body, controller.signal);
      } finally {
        this.finishedAt = performance.now();
      }
      this.recovery.retain(record, bytes, item?.id);
      // Queue results append to the latest manifest without replacing its input. A race still fails closed into pending.
      const revision = item
        ? (await this.options.store.readManifest(p.id)).revision
        : p.revision;
      return await this.recovery.persist(revision);
    } catch (error) {
      if (transportStarted && !this.recovery.hasPending) this.options.journal?.clear();
      if (this.recovery.hasPending && !(error instanceof GenerationError))
        throw new GenerationError(
          'RESULT_SAVE_FAILED',
          true,
          undefined,
          error instanceof ProjectError ? error.code : 'PROJECT_IO',
          true,
        );
      if (error instanceof NaiError)
        throw new GenerationError(
          error.code,
          error.mayHaveReachedServer,
          error.httpStatus,
        );
      if (
        !(error instanceof GenerationError) &&
        !(error instanceof ProjectError) &&
        transportStarted
      )
        throw new GenerationError('NETWORK', true);
      throw error;
    }
  }
}
