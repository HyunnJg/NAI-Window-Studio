import type { WorkspaceDraft } from './renderer/preview/workspaceDraft';

export const SAMPLERS = {
  k_euler_ancestral: 'Euler Ancestral',
  k_euler: 'Euler',
  k_dpmpp_2m: 'DPM++ 2M',
  k_dpmpp_2s_ancestral: 'DPM++ 2S Ancestral',
  k_dpmpp_2m_sde: 'DPM++ 2M SDE',
  k_dpmpp_sde: 'DPM++ SDE',
} as const;

export const NOISE_SCHEDULES = {
  karras: 'Karras',
  native: 'Native',
  exponential: 'Exponential',
  polyexponential: 'Polyexponential',
} as const;

export interface Sampling {
  sampler: keyof typeof SAMPLERS;
  noiseSchedule: keyof typeof NOISE_SCHEDULES;
  cfgRescale: number;
}
export const DEFAULT_SAMPLING: Readonly<Sampling> = {
  sampler: 'k_euler_ancestral',
  noiseSchedule: 'karras',
  cfgRescale: 0,
};

export function isSampler(value: unknown): value is Sampling['sampler'] {
  return typeof value === 'string' && Object.hasOwn(SAMPLERS, value);
}
export function isSchedule(value: unknown): value is Sampling['noiseSchedule'] {
  return typeof value === 'string' && Object.hasOwn(NOISE_SCHEDULES, value);
}
export function isRescale(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}
export function isDefaultSampling(s: Sampling) {
  return (
    s.sampler === DEFAULT_SAMPLING.sampler &&
    s.noiseSchedule === DEFAULT_SAMPLING.noiseSchedule &&
    s.cfgRescale === 0
  );
}

export function samplingLimits(draft: WorkspaceDraft) {
  const medium = draft.model === 'nai-diffusion-5-full-medium';
  return {
    fixedSampler: medium,
    fixedSchedule: draft.family === 'v5',
    fixedRescale: medium,
  };
}

export function supportsSchedule(
  draft: WorkspaceDraft,
  schedule: Sampling['noiseSchedule'],
) {
  if (draft.family === 'v5') return schedule === 'karras';
  const v3 =
    draft.model === 'nai-diffusion-3' ||
    draft.model === 'nai-diffusion-furry-3';
  return schedule !== 'native' || v3;
}

export function effectiveSampling(draft: WorkspaceDraft): Sampling {
  const s = draft.sampling ?? DEFAULT_SAMPLING;
  if (
    !isSampler(s.sampler) ||
    !isSchedule(s.noiseSchedule) ||
    !isRescale(s.cfgRescale)
  )
    throw Error('UNSUPPORTED_DRAFT');
  const limits = samplingLimits(draft);
  return {
    sampler: limits.fixedSampler ? DEFAULT_SAMPLING.sampler : s.sampler,
    noiseSchedule: supportsSchedule(draft, s.noiseSchedule)
      ? s.noiseSchedule
      : DEFAULT_SAMPLING.noiseSchedule,
    cfgRescale: limits.fixedRescale ? 0 : s.cfgRescale,
  };
}

export function samplingLabel(s: { sampler: string; noiseSchedule: string; cfgRescale: number }) {
  const sampler = isSampler(s.sampler) ? SAMPLERS[s.sampler] : s.sampler;
  const schedule = isSchedule(s.noiseSchedule) ? NOISE_SCHEDULES[s.noiseSchedule] : s.noiseSchedule;
  return `${sampler} · ${schedule} · CFG Rescale ${s.cfgRescale}`;
}
