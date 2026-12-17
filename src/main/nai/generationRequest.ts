import { ProjectError } from '../../workspaceProject';
import type { ProjectImageInput } from '../../workspaceProject';
import type {
  GenerationPlan,
  GenerationCode,
  GenerationQueueState,
  GenerationFailure,
} from '../../workspaceGeneration';
import type { ProjectService } from '../projects/projectService';
import { GenerationJournal } from './generationJournal';
import { type CandidateIndex } from '../../workspacePromptPieces';

export class GenerationError extends Error {
  readonly conflictSceneId?: string;

  constructor(
    readonly code: GenerationCode,
    readonly mayHaveReachedServer = false,
    readonly httpStatus?: number,
    readonly projectCode?: ProjectError['code'],
    readonly pendingResult?: true,
    conflictSceneId?: string,
  ) {
    super(code);
    if (
      code === 'QUEUE_INPUT_CHANGED' &&
      typeof conflictSceneId === 'string' &&
      /^[A-Za-z0-9_-]{1,100}$/.test(conflictSceneId)
    )
      this.conflictSceneId = conflictSceneId;
  }
}
export interface Prepared {
  plan: GenerationPlan;
  id: string;
  revision: string;
  input: ProjectImageInput;
  body: Uint8Array;
  expires: number;
}
export interface Reservation {
  state: GenerationQueueState;
  tasks: (Omit<Prepared, 'body'> & {
    sourceDraft: ProjectImageInput['draft'];
    candidate?: CandidateIndex;
  })[];
}

export interface Options {
  journal?: GenerationJournal;
  store: Pick<
    ProjectService,
    'readManifest' | 'image' | 'addPNG' | 'generationSnapshot' | 'create'
  > &
    Partial<
      Pick<
        ProjectService,
        'importReference' | 'referenceBytes' | 'referenceImage'
      >
    >;
  offline: () => boolean;
  sendImage: (bytes: Uint8Array, signal: AbortSignal) => Promise<Uint8Array>;
}

export function generationFailure(error: unknown): GenerationFailure {
  if (error instanceof GenerationError)
    return {
      ok: false,
      code: error.code,
      mayHaveReachedServer: error.mayHaveReachedServer,
      ...(error.httpStatus !== undefined
        ? { httpStatus: error.httpStatus }
        : {}),
      ...(error.projectCode ? { projectCode: error.projectCode } : {}),
      ...(error.pendingResult ? { pendingResult: true as const } : {}),
      ...(error.conflictSceneId
        ? { conflictSceneId: error.conflictSceneId }
        : {}),
    };
  return {
    ok: false,
    code: error instanceof ProjectError ? error.code : 'INVALID_INPUT',
    mayHaveReachedServer: false,
  };
}
