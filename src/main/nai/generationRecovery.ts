import { tx } from '../../interfaceLanguage';
import { createHash } from 'crypto';
import { ProjectError } from '../../workspaceProject';
import type { GeneratedProject } from '../../workspaceGeneration';
import type { Pending, RequestRecord } from './generationJournal';
import { GenerationError } from './generationRequest';
import type { Options } from './generationRequest';

// Recovery has access to the store and journal only. Retrying a write cannot send a request.
export class GenerationRecovery {
  private pending?: Pending;
  private interruption?: string;

  constructor(
    private readonly options: Pick<Options, 'store' | 'journal'>,
    private readonly onSaved: (result: GeneratedProject, itemId?: string) => void,
  ) {
    try {
      const saved = options.journal?.read();
      if (saved?.bytes) this.pending = { ...saved.record, bytes: saved.bytes };
      else if (saved) {
        const { content, input } = saved.record;
        const name =
          content.scenes.find((scene) => scene.id === input.sceneId)?.name ??
          input.sceneId;
        this.interruption = tx('‘{0} / {1}’ (시드 {2}) 요청의 응답을 확인하지 못했습니다.', content.name, name, input.seed);
      }
    } catch {
      this.interruption = tx('이전 생성 복구 기록을 읽을 수 없습니다.');
    }
  }

  get hasPending() { return !!this.pending; }
  get interrupted() { return this.interruption; }

  retain(record: RequestRecord, bytes: Uint8Array, queueItemId?: string) {
    this.pending = { ...record, bytes: Uint8Array.from(bytes), queueItemId };
    this.options.journal?.write(record, bytes);
  }

  discard() {
    this.options.journal?.clear();
    this.interruption = undefined;
    const itemId = this.pending?.queueItemId;
    this.pending = undefined;
    return itemId;
  }

  private saved(result: GeneratedProject) {
    this.options.journal?.clear();
    const itemId = this.pending?.queueItemId;
    this.onSaved(result, itemId);
    this.pending = undefined;
    return result;
  }

  async persist(revision: string): Promise<GeneratedProject> {
    const p = this.pending!;
    try {
      const snapshot = await this.options.store.addPNG(
        p.id,
        revision,
        p.input,
        p.bytes,
        p.imageId,
      );
      const imageId =
        snapshot.project.images[snapshot.project.images.length - 1].id;
      return this.saved({ snapshot, imageId });
    } catch (error) {
      throw new GenerationError(
        'RESULT_SAVE_FAILED',
        true,
        undefined,
        error instanceof ProjectError ? error.code : 'PROJECT_IO',
        true,
      );
    }
  }

  async retrySave(asNewProject = false): Promise<GeneratedProject> {
    if (!this.pending) throw new GenerationError('GENERATION_BUSY');
    try {
      const snapshot = await Promise.resolve()
        .then(() => this.options.store.readManifest(this.pending!.id))
        .catch((error) => {
          if (!asNewProject) throw error;
          return undefined;
        });
      // An ambiguous prior write may already contain this result. Do not append twice.
      const existing = snapshot?.project.images.find(
        (i) => i.id === this.pending!.imageId,
      );
      if (snapshot && existing) {
        if (
          existing.sha256 !==
          createHash('sha256').update(this.pending.bytes).digest('hex')
        )
          throw new ProjectError('PROJECT_CORRUPT');
        await this.options.store.image(this.pending.id, existing.id); // Validate only this already-committed result before releasing the retained PNG.
        return this.saved({ snapshot, imageId: existing.id });
      }
      if (asNewProject === true) {
        const next = await this.options.store.create(
          {
            ...this.pending.content,
            name: `${this.pending.content.name.slice(0, 105)} (이번 결과)`,
          },
          this.pending.id,
        );
        this.options.journal?.write(
          { ...this.pending, id: next.project.id, revision: next.revision },
          this.pending.bytes,
        );
        this.pending.id = next.project.id;
        this.pending.revision = next.revision;
        return await this.persist(next.revision);
      }
      if (!snapshot) throw new ProjectError('PROJECT_NOT_FOUND');
      return await this.persist(snapshot.revision);
    } catch (error) {
      if (error instanceof GenerationError) throw error;
      throw new GenerationError(
        'RESULT_SAVE_FAILED',
        true,
        undefined,
        error instanceof ProjectError ? error.code : 'PROJECT_IO',
        true,
      );
    }
  }
}
