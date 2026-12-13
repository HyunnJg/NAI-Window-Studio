// Settings and literal tag lists observed in the public NovelAI client/docs on 2026-11-24.
// No client implementation or assets are included. Server acceptance remains a separate check.
import type { WorkspaceDraft } from './renderer/preview/workspaceDraft';

export function transparentBackgroundTags(prompt: string) {
  const signs = [1];
  let present = false;
  let suppressed = false;
  const segments = prompt.split(/([+-]?(?:\d+(?:\.\d*)?|\.\d+)::|::)/);
  segments.forEach((segment, i) => {
    if (i % 2) {
      if (segment === '::') {
        if (signs.length > 1) signs.pop();
      } else {
        signs.push(
          signs[signs.length - 1] * Math.sign(Number(segment.slice(0, -2))),
        );
      }
    } else if (
      /(?:^|[,\n{[])\s*transparent[ \t]+background\s*(?=$|[,\n}\]])/i.test(
        segment,
      )
    ) {
      present = true;
      if (signs[signs.length - 1] <= 0) suppressed = true;
    }
  });
  return { present, suppressed };
}

export const V5_QUALITY_TAGS = Object.freeze({
  none: '',
  light: 'very aesthetic, amazing quality, no text',
  standard: 'very aesthetic, masterpiece, no text',
});
const heavy =
  'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page';
export const V5_UC_PRESETS = Object.freeze({
  none: '',
  light:
    'lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::',
  heavy,
  human: `${heavy}, @_@, mismatched pupils, glowing eyes, bad anatomy`,
  furry:
    '{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic',
});

// Both the local preview and the request binder use the expanded draft.
export function generationPrompts(d: WorkspaceDraft) {
  const v5 = d.family === 'v5';
  const quality = d.qualityTags ?? 'none';
  const uc = d.ucPreset ?? 'none';
  if (
    !Object.hasOwn(V5_QUALITY_TAGS, quality) ||
    !Object.hasOwn(V5_UC_PRESETS, uc)
  )
    throw new Error('INVALID_INPUT');
  const join = (a: string, b: string) => [a, b].filter(Boolean).join(', ');
  const transparent = v5 && d.transparentBackground;
  const basePrompt =
    transparent && !transparentBackgroundTags(d.prompt).present
      ? join(d.prompt, 'transparent background')
      : d.prompt;
  const prompt = v5 ? join(basePrompt, V5_QUALITY_TAGS[quality]) : basePrompt;
  const negative = v5
    ? join(V5_UC_PRESETS[uc], d.negativePrompt)
    : d.negativePrompt;
  return { prompt, negative, transparent };
}

export const V5_SIZES = Object.freeze({
  portrait: { width: 832, height: 1216 },
  landscape: { width: 1216, height: 832 },
  square: { width: 1024, height: 1024 },
});

// Official V5 multi-character limit; storage may preserve additional disabled entries.
export const V5_CHARACTER_LIMIT = 22;
