import { tx } from './interfaceLanguage';
import type { NaiErrorCode } from './naiAuth';

export type DirectorTool =
  'bg-removal' | 'lineart' | 'sketch' | 'colorize' | 'emotion' | 'declutter';

export const editToolNames = {
  get 'bg-removal'() { return tx('배경 제거'); }, get lineart() { return tx('선화'); }, get sketch() { return tx('스케치'); }, get colorize() { return tx('채색'); },
  get emotion() { return tx('표정 변경'); }, get declutter() { return tx('글자·잡물 제거'); }, get 'pixel-snap'() { return tx('픽셀 스냅'); },
} as const;
export type EditTool = keyof typeof editToolNames;

export const DIRECTOR_EMOTIONS = [
  'neutral',
  'happy',
  'sad',
  'angry',
  'scared',
  'surprised',
  'tired',
  'excited',
  'nervous',
  'thinking',
  'confused',
  'shy',
  'disgusted',
  'smug',
  'bored',
  'laughing',
  'irritated',
  'aroused',
  'embarrassed',
  'worried',
  'love',
  'determined',
  'hurt',
  'playful',
] as const;

export const DIRECTOR_INPUT_BYTES = 32 * 1024 * 1024;
export const DIRECTOR_INPUT_PIXELS = 16 * 1024 * 1024;
export const DIRECTOR_PROMPT_LIMIT = 2000;

export interface DirectorRequest {
  requestId?: string;
  tool: DirectorTool;
  image: Uint8Array;
  prompt?: string;
  emotion?: string;
  defry?: number;
}

export type DirectorErrorCode =
  | NaiErrorCode
  | 'BUSY'
  | 'DIRECTOR_INVALID_REQUEST'
  | 'DIRECTOR_ACCESS_DENIED'
  | 'DIRECTOR_PAYMENT_REQUIRED'
  | 'DIRECTOR_RATE_LIMITED'
  | 'DIRECTOR_SERVICE_ERROR';

export type DirectorReply =
  { ok: true; images: Uint8Array[] } | { ok: false; code: DirectorErrorCode };
