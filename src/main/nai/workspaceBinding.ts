import { randomInt } from 'crypto';
import { isDefaultSampling } from '../../workspaceSampling';
import { expandGenerationDraft, type CandidateIndex } from '../../workspacePromptPieces';
import type { WorkspaceScene } from '../../renderer/preview/workspaceDraft';
import type { ProjectImageInput, ImageBinding } from '../../workspaceProject';
import { referenceDescription } from '../../workspaceReference';
import { shotInput, validShotSeed } from '../../workspaceShotInput';

export function bindBasicGeneration(
  scene: WorkspaceScene,
  random = () => randomInt(4294967296),
  images: {
    reference?: Uint8Array;
    references?: Uint8Array[];
    img2img?: Uint8Array;
    inpaintSource?: Uint8Array;
    inpaintMask?: Uint8Array;
  } = {},
  candidate?: CandidateIndex,
) {
  if (!validShotSeed(scene.draft)) throw new Error('INVALID_INPUT');
  const seed =
    scene.draft.seedMode === 'fixed' ? Number(scene.draft.seed) : random();
  const d = expandGenerationDraft(scene.draft, seed, candidate ? { candidate } : undefined);
  const {
    model, sampling, v3, v5, references, variation, characters, steps, scale,
    prompt, negative, transparent, size, inpaint,
  } = shotInput(d);
  const uploads =
    images.references ?? (images.reference ? [images.reference] : []);
  if (
    uploads.length !== references.length ||
    (variation && !images.img2img) ||
    (inpaint && (!images.inpaintSource || !images.inpaintMask))
  )
    throw new Error('UNSUPPORTED_DRAFT');
  const captions = (negativeCaption: boolean) =>
    characters.map((c) => ({
      char_caption: negativeCaption ? c.negativePrompt : c.prompt,
      // Neutral center; use_coords=false delegates placement to the model.
      centers: [{ x: 0.5, y: 0.5 }],
    }));
  const condition = (text: string) => ({
    caption: { base_caption: text, char_captions: captions(false) },
    use_coords: false,
    use_order: true,
  });
  const captionVersion = v5 ? 4 : 3;
  let action = 'generate';
  if (inpaint) action = 'infill';
  else if (variation) action = 'img2img';
  const request = {
    input: prompt,
    model: inpaint ? ('nai-diffusion-3-inpainting' as const) : model,
    action,
    parameters: {
      params_version: v3 ? 1 : captionVersion,
      ...size,
      steps,
      scale,
      seed,
      n_samples: 1,
      sampler: sampling.sampler,
      noise_schedule: sampling.noiseSchedule,
      cfg_rescale: sampling.cfgRescale,
      ...(references.length > 0
        ? {
            director_reference_images: uploads.map((bytes) =>
              Buffer.from(bytes).toString('base64'),
            ),
            director_reference_descriptions: references.map((ref) => ({
              caption: {
                base_caption: referenceDescription(ref),
                char_captions: [],
              },
              legacy_uc: false,
            })),
            director_reference_information_extracted: references.map(() => 1),
            director_reference_strength_values: references.map(
              (ref) => ref.strength,
            ),
            director_reference_secondary_strength_values: references.map(
              () => 0,
            ),
          }
        : {}),
      ...(variation && images.img2img
        ? {
            image: Buffer.from(images.img2img).toString('base64'),
            strength: variation.strength,
            noise: variation.noise,
          }
        : {}),
      ...(inpaint &&
        images.inpaintSource &&
        images.inpaintMask && {
          image: Buffer.from(images.inpaintSource).toString('base64'),
          mask: Buffer.from(images.inpaintMask).toString('base64'),
          add_original_image: true,
          strength: 1,
          noise: 0,
        }),
      negative_prompt: negative,
      ...(v3
        ? { sm: false, sm_dyn: false, legacy: false }
        : {
            v4_prompt: condition(prompt),
            v4_negative_prompt:
              v5 || d.model
                ? {
                    caption: {
                      base_caption: negative,
                      char_captions: captions(true),
                    },
                    legacy_uc: false,
                  }
                : condition(negative),
          }),
      ...(v5
        ? {
            image_format: 'png',
            ...(transparent
              ? { tag_hint_transparent_background: true, straight_alpha: true }
              : {}),
            use_coords: false,
            legacy_uc: false,
            legacy: false,
            legacy_v3_extend: false,
            dynamic_thresholding: false,
            skip_cfg_above_sigma: null,
            deliberate_euler_ancestral_bug: false,
            prefer_brownian: true,
            extra_noise_seed: variation ? seed : Math.max(0, seed - 1),
          }
        : {}),
    },
  };
  const input: ProjectImageInput = {
    sceneId: scene.id,
    model: request.model,
    sampler: request.parameters.sampler,
    noiseSchedule: request.parameters.noise_schedule,
    seed,
    draft: structuredClone(d),
  };
  let bindingId: ImageBinding['id'] = 'nai-v45-basic512-v1';
  if (isDefaultSampling(sampling)) delete input.draft.sampling;
  else input.draft.sampling = sampling;
  if (v5) bindingId = 'nai-v5-full-v1';
  if (v5 && characters.length) bindingId = 'nai-v5-characters-auto-v1';
  if (d.model || !['portrait', 'landscape', 'square'].includes(d.resolution))
    bindingId = 'nai-catalog-v1';
  if (references.length) bindingId = 'nai-v5-reference-v1';
  if (variation)
    bindingId = references.length
      ? 'nai-v5-img2img-reference-v1'
      : 'nai-v5-img2img-v1';
  if (inpaint) bindingId = 'nai-v3-inpaint-v1';
  return { request, input, bindingId, characterCount: characters.length };
}
