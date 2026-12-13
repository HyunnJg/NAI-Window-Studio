import { tx } from '../../interfaceLanguage';
import { allowedSize, modelId, characterLimit } from '../../workspaceCatalog';
import { resolutionMap } from '../backends/imageGen';
import type { WorkspaceDraft } from '../preview/workspaceDraft';
import type { PNGMetadata } from './pngMetadata';
import { V5_CHARACTER_LIMIT } from '../../workspaceGenerationSettings';
import { DEFAULT_SAMPLING, isDefaultSampling, isRescale, isSampler, isSchedule, samplingLimits, supportsSchedule } from '../../workspaceSampling';

export type ImportField =
  'prompt' | 'negativePrompt' | 'characters' | 'settings' | 'seed';
export interface ImportCharacter {
  prompt: string;
  negativePrompt: string;
}
export interface MetadataImportPlan {
  prompt?: string;
  negativePrompt?: string;
  characters?: ImportCharacter[];
  seed?: string;
  settings: Partial<Pick<WorkspaceDraft, 'resolution' | 'steps' | 'guidance' | 'sampling'>>;
  notices: string[];
  source: PNGMetadata['source'];
}
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length <= 65536 && !v.includes('\0')
    ? v
    : undefined;
const number = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
function sourceValue(value: unknown) {
  if (typeof value === 'string') return value.length > 80 ? value.slice(0, 80) + '…' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return tx('알 수 없는 형식');
}
export function planMetadataImport(
  metadata: PNGMetadata,
  draft: WorkspaceDraft,
): MetadataImportPlan {
  const c = metadata.comment;
  const positive = record(c.v4_prompt);
  const negative = record(c.v4_negative_prompt);
  const pc = record(positive.caption);
  const nc = record(negative.caption);
  const notices: string[] = [];
  const plan: MetadataImportPlan = {
    settings: {},
    notices,
    source: metadata.source,
  };
  plan.prompt =
    text(pc.base_caption) ?? text(c.prompt) ?? text(metadata.description);
  plan.negativePrompt =
    text(nc.base_caption) ?? text(c.uc) ?? text(c.negative_prompt);
  const seed = number(c.seed);
  if (
    seed !== undefined &&
    Number.isInteger(seed) &&
    seed >= 0 &&
    seed <= 4294967295
  )
    plan.seed = String(seed);
  else if (c.seed !== undefined)
    notices.push(tx('원본 시드({0})를 적용할 수 없어 현재 값을 유지합니다.', sourceValue(c.seed)));
  const chars: unknown = pc.char_captions;
  const negatives: unknown = nc.char_captions;
  if (Array.isArray(chars)) {
    const neg = Array.isArray(negatives) ? negatives : [];
    if (
      chars.length <= V5_CHARACTER_LIMIT &&
      (neg.length === 0 || neg.length === chars.length) &&
      chars.every(
        (p, i) =>
          text(record(p).char_caption) !== undefined &&
          (neg.length === 0 || text(record(neg[i]).char_caption) !== undefined),
      )
    ) {
      if (chars.length > characterLimit(draft))
        notices.push(
          tx('가져온 캐릭터는 입력으로 보관합니다. 현재 모델에서 사용할 수 있는 캐릭터 수를 확인하세요.'),
        );
      plan.characters = chars.map((p, i) => ({
        prompt: text(record(p).char_caption)!,
        negativePrompt: neg.length ? text(record(neg[i]).char_caption)! : '',
      }));
      if (positive.use_coords === true)
        notices.push(
          tx('캐릭터 좌표는 가져오지 않고 파일에 적힌 순서의 텍스트를 자동 배치로 적용합니다.'),
        );
    } else
      notices.push(
        tx('캐릭터 수·입력 또는 긍정/부정 대응을 확인할 수 없어 캐릭터는 가져오지 않습니다.'),
      );
  }
  const width = number(c.width) ?? metadata.width;
  const height = number(c.height) ?? metadata.height;
  if (draft.family === 'v5' || draft.model) {
    const size = Object.entries(resolutionMap).find(
      ([k, s]) => k !== 'custom' && s.width === width && s.height === height,
    )?.[0];
    if (size) plan.settings.resolution = size as WorkspaceDraft['resolution'];
    else if (width && height && allowedSize(width, height))
      plan.settings.resolution = `${width}x${height}`;
    else
      notices.push(
        tx('원본 크기({0}×{1})를 지원하지 않아 현재 크기를 유지합니다.', width ?? '?', height ?? '?'),
      );
    const steps = number(c.steps);
    const scale = number(c.scale);
    if (
      steps !== undefined &&
      Number.isInteger(steps) &&
      steps >= 1 &&
      steps <= 50
    )
      plan.settings.steps = String(steps);
    else if (c.steps !== undefined)
      notices.push(tx('원본 스텝({0})을 적용할 수 없어 현재 값을 유지합니다.', sourceValue(c.steps)));
    if (scale !== undefined && scale > 0 && scale <= 10)
      plan.settings.guidance = String(scale);
    else if (c.scale !== undefined)
      notices.push(tx('원본 가이던스({0})를 적용할 수 없어 현재 값을 유지합니다.', sourceValue(c.scale)));
  } else if (
    width === 512 &&
    height === 512 &&
    c.steps === 28 &&
    c.scale === 5
  ) {
    plan.settings = { resolution: 'square', steps: '28', guidance: '5' };
  } else
    notices.push(
      tx('현재 V4.5 경로의 고정 512px 설정과 달라 생성 설정은 유지합니다.'),
    );
  const limits = samplingLimits(draft);
  const sampling = { ...(draft.sampling ?? DEFAULT_SAMPLING) };
  if (c.sampler !== undefined) {
    if (isSampler(c.sampler) && !limits.fixedSampler) {
      sampling.sampler = c.sampler;
      plan.settings.sampling = sampling;
    } else if (c.sampler !== DEFAULT_SAMPLING.sampler)
      notices.push(tx('원본 샘플러({0})를 현재 모델에 적용할 수 없어 기존 선택을 유지합니다.', sourceValue(c.sampler)));
  }
  if (c.noise_schedule !== undefined) {
    if (isSchedule(c.noise_schedule) && !limits.fixedSchedule && supportsSchedule(draft, c.noise_schedule)) {
      sampling.noiseSchedule = c.noise_schedule;
      plan.settings.sampling = sampling;
    } else if (c.noise_schedule !== DEFAULT_SAMPLING.noiseSchedule)
      notices.push(tx('원본 노이즈 스케줄({0})을 현재 모델에 적용할 수 없어 기존 선택을 유지합니다.', sourceValue(c.noise_schedule)));
  }
  if (c.cfg_rescale !== undefined) {
    if (isRescale(c.cfg_rescale) && !limits.fixedRescale) {
      sampling.cfgRescale = c.cfg_rescale;
      plan.settings.sampling = sampling;
    } else if (c.cfg_rescale !== 0)
      notices.push(tx('원본 CFG Rescale({0})를 현재 모델에 적용할 수 없어 기존 값을 유지합니다.', sourceValue(c.cfg_rescale)));
  }
  if (c.sm === true || c.sm_dyn === true)
    notices.push(tx('원본 SMEA·SMEA DYN 설정은 적용하지 않습니다.'));
  if (
    c.strength !== undefined ||
    c.image !== undefined ||
    c.reference_image_multiple !== undefined ||
    c.reference_image !== undefined ||
    c.director_reference_images !== undefined ||
    (Array.isArray(c.director_reference_strengths) &&
      c.director_reference_strengths.length > 0) ||
    (Array.isArray(c.director_reference_descriptions) &&
      c.director_reference_descriptions.length > 0)
  )
    notices.push(
      tx('Image2Image·참조 이미지·Vibe 정보는 가져오지 않습니다. 현재 씬의 참조 선택은 유지합니다. 메타데이터만으로 원본 결과를 재현할 수 없습니다.'),
    );
  const originalModel = c.model;
  if (originalModel !== undefined && originalModel !== modelId(draft))
    notices.push(
      tx('원본 모델({0})과 현재 선택 모델이 다릅니다. 현재 모델을 유지합니다.', sourceValue(originalModel)),
    );
  return plan;
}
export function availableImportFields(plan: MetadataImportPlan): ImportField[] {
  const fields: ImportField[] = [];
  if (plan.prompt !== undefined) fields.push('prompt');
  if (plan.negativePrompt !== undefined) fields.push('negativePrompt');
  if (plan.characters !== undefined) fields.push('characters');
  if (Object.keys(plan.settings).length) fields.push('settings');
  if (plan.seed !== undefined) fields.push('seed');
  return fields;
}
export function applyMetadataImport(
  draft: WorkspaceDraft,
  plan: MetadataImportPlan,
  fields: ImportField[],
  id = () => crypto.randomUUID(),
): WorkspaceDraft {
  const next = structuredClone(draft);
  const selected = new Set(fields);
  // Imported captions are final text; disable only the corresponding auto-append.
  if (selected.has('prompt') && plan.prompt !== undefined) {
    next.prompt = plan.prompt;
    delete next.transparentBackground;
    if (next.qualityTags !== undefined) next.qualityTags = 'none';
  }
  if (selected.has('negativePrompt') && plan.negativePrompt !== undefined) {
    next.negativePrompt = plan.negativePrompt;
    if (next.ucPreset !== undefined) next.ucPreset = 'none';
  }
  if (selected.has('characters') && plan.characters !== undefined) {
    next.characters = plan.characters.map((c) => ({
      ...c,
      id: id(),
      enabled: true,
      cell: { row: 2, column: 2 },
    }));
    next.placement = 'auto';
  }
  if (selected.has('settings')) {
    Object.assign(next, plan.settings);
    if (next.sampling && isDefaultSampling(next.sampling)) delete next.sampling;
  }
  if (selected.has('seed') && plan.seed !== undefined) {
    next.seed = plan.seed;
    next.seedMode = 'fixed';
  }
  return next;
}
