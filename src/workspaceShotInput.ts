import { effectiveSampling } from './workspaceSampling';
import { unexpanded } from './workspacePromptPieces';
import { MODELS, modelId, draftSize, characterLimit } from './workspaceCatalog';
import type { WorkspaceDraft } from './renderer/preview/workspaceDraft';
import { validateReference, validateVariation } from './workspaceProject';
import { REFERENCE_LIMITS, sceneReferences } from './workspaceReference';
import { hasActiveCharacterPrompt } from './workspaceCharacterInput';
import { generationPrompts } from './workspaceGenerationSettings';

export function validShotSeed(d: WorkspaceDraft) {
  return (
    d.seedMode === 'random' ||
    (d.seedMode === 'fixed' &&
      /^\d+$/.test(d.seed) &&
      Number(d.seed) <= 0xffffffff)
  );
}

export class ShotInputError extends Error {
  constructor(
    readonly field:
      | 'reference'
      | 'variation'
      | 'characters'
      | 'settings'
      | 'inpaint'
      | 'syntax',
  ) {
    super('UNSUPPORTED_DRAFT');
  }
}

// Validate the expanded inputs before any asset reads in a preview. Only the
// main process checks uploaded bytes and builds the actual request.
export function shotInput(d: WorkspaceDraft) {
  const medium = d.model === 'nai-diffusion-5-full-medium';
  const model = modelId(d);
  const sampling = effectiveSampling(d);
  if (
    !Object.hasOwn(MODELS, model) ||
    model.startsWith('nai-diffusion-5-') !== (d.family === 'v5')
  )
    throw Error('UNSUPPORTED_DRAFT');
  const v3 = model === 'nai-diffusion-3' || model === 'nai-diffusion-furry-3';
  const v5 = d.family === 'v5';
  const references = sceneReferences(d).map(validateReference);
  if (
    references.length > REFERENCE_LIMITS.cards ||
    (references.length > 0 && (!v5 || medium)) ||
    (!d.reference && d.additionalReferences?.length)
  )
    throw new ShotInputError('reference');
  const variation = d.img2img ? validateVariation(d.img2img) : undefined;
  if (variation && !v5) throw new ShotInputError('variation');
  const enabledCharacters = d.characters.filter((c) => c.enabled);
  if (
    enabledCharacters.some(
      (c) =>
        typeof c.prompt !== 'string' || typeof c.negativePrompt !== 'string',
    )
  )
    throw new ShotInputError('characters');
  const characters = enabledCharacters.filter(hasActiveCharacterPrompt);
  const steps = Number(d.steps);
  const scale = Number(d.guidance);
  if (
    [
      d.prompt,
      d.negativePrompt,
      ...characters.flatMap((c) => [c.prompt, c.negativePrompt]),
    ].some(unexpanded)
  )
    throw new ShotInputError('syntax');
  if (
    characters.length > 0 &&
    (characterLimit(d) === 0 ||
      d.placement !== 'auto' ||
      characters.length > characterLimit(d) ||
      characters.some(
        (c) => !c.prompt?.trim() || typeof c.negativePrompt !== 'string',
      ))
  )
    throw new ShotInputError('characters');
  if (!['v4.5', 'v5'].includes(d.family)) throw Error('UNSUPPORTED_DRAFT');
  if (v5 || d.model) {
    if (
      !/^\d+$/.test(d.steps) ||
      !Number.isInteger(steps) ||
      steps < 1 ||
      steps > 50 ||
      !d.guidance.trim() ||
      !Number.isFinite(scale) ||
      scale <= 0 ||
      scale > 10
    )
      throw new ShotInputError('settings');
  } else if (
    d.resolution !== 'square' ||
    d.steps !== '28' ||
    d.guidance !== '5' ||
    (d.qualityTags !== undefined && d.qualityTags !== 'none') ||
    (d.ucPreset !== undefined && d.ucPreset !== 'none')
  )
    throw Error('UNSUPPORTED_DRAFT');
  const { prompt, negative, transparent } = generationPrompts(d);
  const size = draftSize(d);
  if (
    variation &&
    (variation.width !== size.width || variation.height !== size.height)
  )
    throw new ShotInputError('variation');
  const inpaint = d.inpaintSource;
  if (
    (inpaint || d.inpaintMask) &&
    (model !== 'nai-diffusion-3' ||
      references.length > 0 ||
      variation ||
      !inpaint ||
      !d.inpaintMask ||
      [inpaint, d.inpaintMask].some(
        (asset) => asset.width !== size.width || asset.height !== size.height,
      ))
  )
    throw new ShotInputError('inpaint');
  return {
    model,
    sampling,
    v3,
    v5,
    references,
    variation,
    characters,
    steps,
    scale,
    prompt,
    negative,
    transparent,
    size,
    inpaint,
  };
}
