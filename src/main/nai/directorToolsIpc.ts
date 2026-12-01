import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import sharp from 'sharp';
import {
  DIRECTOR_EMOTIONS,
  DIRECTOR_INPUT_BYTES,
  DIRECTOR_INPUT_PIXELS,
  DIRECTOR_PROMPT_LIMIT,
} from '../../directorTools';
import type { DirectorReply, DirectorRequest } from '../../directorTools';
import { NaiError } from './errors';
import {
  IMAGE_RESPONSE_LIMITS,
  readNaiImageArchive,
  validatePNGBytes,
} from './imageResponse';
import type { NaiTokenStore } from './tokenStore';

const ENDPOINT = 'https://image.novelai.net/ai/augment-image';

function httpFailure(status: number) {
  if (status === 400 || status === 422) return 'DIRECTOR_INVALID_REQUEST';
  if (status === 401 || status === 403) return 'DIRECTOR_ACCESS_DENIED';
  if (status === 402) return 'DIRECTOR_PAYMENT_REQUIRED';
  if (status === 429) return 'DIRECTOR_RATE_LIMITED';
  if (status >= 500 && status < 600) return 'DIRECTOR_SERVICE_ERROR';
  return 'HTTP_ERROR';
}
const modes = [
  'bg-removal',
  'lineart',
  'sketch',
  'colorize',
  'emotion',
  'declutter',
];

function validRequestId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
  );
}

async function buildRequest(input: DirectorRequest) {
  if (
    !input ||
    !modes.includes(input.tool) ||
    !(input.image instanceof Uint8Array) ||
    !input.image.length ||
    input.image.length > DIRECTOR_INPUT_BYTES
  )
    throw new NaiError('INVALID_INPUT');
  const guided = input.tool === 'colorize' || input.tool === 'emotion';
  const prompt = input.prompt ?? '';
  const defry = input.defry ?? 0;
  if (
    typeof prompt !== 'string' ||
    prompt.length > DIRECTOR_PROMPT_LIMIT ||
    !Number.isInteger(defry) ||
    defry < 0 ||
    defry > 5 ||
    (input.tool === 'emotion' &&
      !DIRECTOR_EMOTIONS.some((e) => e === input.emotion))
  )
    throw new NaiError('INVALID_INPUT');

  try {
    // Re-encode a single frame so private PNG text and profiles are never sent.
    const source = validatePNGBytes(input.image);
    const { data, info } = await sharp(Buffer.from(source), {
      limitInputPixels: DIRECTOR_INPUT_PIXELS,
      animated: false,
    })
      .png()
      .toBuffer({ resolveWithObject: true });
    if (data.length > DIRECTOR_INPUT_BYTES) throw new NaiError('INVALID_INPUT');
    return JSON.stringify({
      req_type: input.tool,
      image: data.toString('base64'),
      width: info.width,
      height: info.height,
      ...(guided
        ? {
            defry,
            prompt:
              input.tool === 'emotion' ? input.emotion + ';;' + prompt : prompt,
          }
        : {}),
    });
  } catch {
    throw new NaiError('INVALID_INPUT');
  }
}

async function readArchive(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) throw new NaiError('INVALID_IMAGE_RESPONSE');
  let cancelPending: Promise<void> | undefined;
  const abortRead = () => {
    cancelPending = reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', abortRead, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > IMAGE_RESPONSE_LIMITS.zipBytes) {
        await reader.cancel();
        throw new NaiError('RESPONSE_TOO_LARGE');
      }
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    signal.removeEventListener('abort', abortRead);
    await cancelPending;
    reader.releaseLock();
  }
}

export function registerDirectorTools(
  ipc: Pick<IpcMain, 'handle'>,
  store: Pick<NaiTokenStore, 'read' | 'revision'>,
  offline: () => boolean,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  request: (url: string, options: RequestInit) => Promise<Response>,
) {
  let active:
    | {
        id?: string;
        sender: IpcMainInvokeEvent['sender'];
        frame: IpcMainInvokeEvent['senderFrame'];
        controller: AbortController;
      }
    | undefined;

  ipc.handle('nai-director-cancel', (event, id: unknown) => {
    if (
      !trusted(event) ||
      !validRequestId(id) ||
      active?.id !== id ||
      active.sender !== event.sender ||
      active.frame !== event.senderFrame ||
      active.controller.signal.aborted
    )
      return false;
    active.controller.abort(new NaiError('CANCELLED'));
    return true;
  });
  ipc.handle(
    'nai-director-transform',
    async (event, input: DirectorRequest): Promise<DirectorReply> => {
      if (!trusted(event)) return { ok: false, code: 'UNTRUSTED_SENDER' };
      const id = input?.requestId;
      if (id !== undefined && !validRequestId(id))
        return { ok: false, code: 'INVALID_INPUT' };
      if (active) return { ok: false, code: 'BUSY' };
      const controller = new AbortController();
      const { signal } = controller;
      active = {
        id,
        sender: event.sender,
        frame: event.senderFrame,
        controller,
      };
      const timer = setTimeout(
        () => controller.abort(new NaiError('TIMEOUT')),
        90000,
      );
      const revision = store.revision;
      const guard = () => {
        signal.throwIfAborted();
        if (!trusted(event)) throw new NaiError('UNTRUSTED_SENDER');
        if (offline()) throw new NaiError('OFFLINE');
        if (revision !== store.revision) throw new NaiError('CANCELLED');
      };
      try {
        guard();
        const body = await buildRequest(input);
        guard();
        const token = await store.read();
        guard();
        const response = await request(ENDPOINT, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          body,
          signal,
        });
        // A transport can settle with a response after an abort. Release its
        // body before freeing the slot, even when we will discard that reply.
        if (!response.ok || signal.aborted) {
          await response.body?.cancel().catch(() => undefined);
          guard();
          return { ok: false, code: httpFailure(response.status) };
        }
        guard();
        const archive = await readArchive(response, signal);
        guard();
        const images = await readNaiImageArchive(
          archive,
          input.tool === 'bg-removal' ? 3 : 1,
          signal,
        );
        guard();
        return { ok: true, images };
      } catch (error) {
        const reason = signal.aborted ? signal.reason : error;
        return {
          ok: false,
          code: reason instanceof NaiError ? reason.code : 'NETWORK',
        };
      } finally {
        clearTimeout(timer);
        active = undefined;
      }
    },
  );
}
