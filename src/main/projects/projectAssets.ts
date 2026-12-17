/* eslint import/prefer-default-export: off, no-bitwise: off, no-restricted-syntax: off -- Ordered filesystem operations and POSIX open flags. */
import fs from 'fs';
import sharp from 'sharp';
import path from 'path';
import { randomUUID } from 'crypto';
import {
  REFERENCE_LIMITS,
  referenceSize,
  imageFormat,
  isInpaintPurpose,
  VARIATION_DEFAULTS,
  sceneReferences,
  setSceneReferences,
} from '../../workspaceReference';
import { draftSize } from '../../workspaceCatalog';
import type { ImagePurpose, ReferenceAsset } from '../../workspaceReference';
import {
  PROJECT_LIMITS,
  ProjectError,
  projectCheck,
  projectId,
  projectHash,
  validateReference,
  validateVariation,
  validateReferenceAsset,
  projectReferences,
  remainingProjectBytes,
} from '../../workspaceProject';
import type { ProjectContent, WorkspaceProject } from '../../workspaceProject';
import { validatePNGBytes } from '../nai/imageResponse';
import { ProjectFiles, hash, io, read, syncDirectory, immutable } from './projectFiles';
import { ProjectManifests } from './projectManifests';

export class ProjectAssets {
  constructor(
    private readonly files: ProjectFiles,
    private readonly manifests: ProjectManifests,
  ) {}

  verifyImages(project: WorkspaceProject) {
    for (const image of project.images) {
      let bytes: Uint8Array;
      try {
        bytes = read(
          path.join(
            this.files.directory([project.id, 'images']),
            `${image.sha256}.png`,
          ),
          32 * 1024 * 1024,
        );
      } catch {
        throw new ProjectError('PROJECT_CORRUPT');
      }
      projectCheck(
        bytes.length === image.pngBytes && hash(bytes) === image.sha256,
        'PROJECT_CORRUPT',
      );
    }
  }

  image(id: string, imageId: string, revision?: string): Uint8Array {
    return io(() => {
      projectId(imageId);
      const snapshot = this.manifests.readManifest(id);
      if (revision !== undefined)
        projectCheck(snapshot.revision === revision && !snapshot.project.trashedImageIds?.includes(imageId), 'PROJECT_CONFLICT');
      const image = snapshot.project.images.find((item) => item.id === imageId);
      projectCheck(image, 'PROJECT_NOT_FOUND');
      const bytes = this.readPNG(id, image.sha256);
      projectCheck(bytes.length === image.pngBytes, 'PROJECT_CORRUPT');
      return bytes;
    });
  }

  readPNG(id: string, sha256: string): Uint8Array {
    return io(() => {
      projectHash(sha256);
      this.files.folder(id);
      const bytes = read(
        path.join(this.files.directory([id, 'images']), `${sha256}.png`),
        32 * 1024 * 1024,
      );
      projectCheck(hash(bytes) === sha256, 'PROJECT_CORRUPT');
      return Uint8Array.from(bytes);
    });
  }

  private referenceFile(
    id: string,
    sha256: string,
    expectedBytes: number,
    extension = 'png',
  ): Uint8Array {
    projectHash(sha256);
    let bytes: Uint8Array;
    try {
      bytes = read(
        path.join(this.files.directory([id, 'references']), `${sha256}.${extension}`),
        REFERENCE_LIMITS.sourceBytes,
      );
    } catch {
      throw new ProjectError('PROJECT_CORRUPT');
    }
    projectCheck(
      hash(bytes) === sha256 && bytes.length === expectedBytes,
      'PROJECT_CORRUPT',
    );
    return bytes;
  }

  referenceBytes(id: string, value: unknown): Uint8Array {
    return io(() => {
      let r: ReferenceAsset;
      if (value && typeof value === 'object' && 'role' in value)
        r = validateReference(value);
      else if (value && typeof value === 'object' && 'noise' in value)
        r = validateVariation(value);
      else r = validateReferenceAsset(value);
      this.referenceFile(id, r.sourceHash, r.sourceBytes, r.sourceFormat);
      const bytes = this.referenceFile(id, r.uploadHash, r.uploadBytes);
      const b = Buffer.from(bytes);
      projectCheck(
        b.readUInt32BE(16) === r.width && b.readUInt32BE(20) === r.height,
        'PROJECT_CORRUPT',
      );
      return Uint8Array.from(bytes);
    });
  }

  verifyReferences(project: WorkspaceProject) {
    const seen = new Set<string>();
    for (const r of projectReferences(project, project.images)) {
      const key = JSON.stringify(r);
      if (!seen.has(key)) {
        this.referenceBytes(project.id, r);
        seen.add(key);
      }
    }
  }

  copyReferences(sourceId: string, project: WorkspaceProject, stage: string) {
    const refs = projectReferences(project, project.images);
    if (!refs.length) return;
    const target = path.join(stage, 'references');
    fs.mkdirSync(target, { mode: 0o700 });
    for (const r of new Map(
      refs.map((item) => [JSON.stringify(item), item]),
    ).values()) {
      this.referenceBytes(sourceId, r);
      for (const [sha, size, extension] of [
        [r.sourceHash, r.sourceBytes, r.sourceFormat ?? 'png'],
        [r.uploadHash, r.uploadBytes, 'png'],
      ] as const)
        immutable(
          path.join(target, `${sha}.${extension}`),
          this.referenceFile(sourceId, sha, size, extension),
        );
    }
    syncDirectory(target);
  }

  referenceImage(
    id: string,
    sceneId: string,
    purpose?: ImagePurpose,
    referenceId?: string,
    revision?: string,
  ): Uint8Array {
    const snapshot = this.manifests.readManifest(id);
    if (revision !== undefined) projectCheck(snapshot.revision === revision, 'PROJECT_CONFLICT');
    const draft = snapshot.project.scenes.find(
      (scene) => scene.id === sceneId,
    )?.draft;
    projectCheck(
      purpose === undefined ||
        purpose === 'reference' ||
        purpose === 'img2img' ||
        isInpaintPurpose(purpose),
    );
    if (referenceId !== undefined) {
      projectCheck(purpose === 'reference');
      projectId(referenceId);
      const selected =
        draft && sceneReferences(draft).find((r) => r.id === referenceId);
      projectCheck(selected, 'PROJECT_NOT_FOUND');
      return this.referenceBytes(id, selected);
    }
    const reference = purpose
      ? draft?.[purpose]
      : (draft?.reference ?? draft?.img2img);
    projectCheck(reference, 'PROJECT_NOT_FOUND');
    return this.referenceBytes(id, reference);
  }

  async importReference(
    id: string,
    revision: string,
    value: Uint8Array,
    purpose: ImagePurpose = 'reference',
    referenceTarget: string | undefined = undefined,
    inpaintScene?: ProjectContent['scenes'][number],
  ): Promise<ReferenceAsset> {
    projectId(id);
    projectHash(revision);
    projectCheck(
      value instanceof Uint8Array &&
        value.byteLength > 0 &&
        value.byteLength <= REFERENCE_LIMITS.sourceBytes,
    );
    projectCheck(
      purpose === 'reference' ||
        purpose === 'img2img' ||
        isInpaintPurpose(purpose),
    );
    const current = this.manifests.readManifest(id);
    projectCheck(current.revision === revision, 'PROJECT_CONFLICT');
    const scene = inpaintScene ?? current.project.scenes.find(
      (s) => s.id === current.project.selectedSceneId,
    )!;
    let referenceIndex = 0;
    if (referenceTarget !== undefined) {
      projectCheck(purpose === 'reference');
      const refs = sceneReferences(scene.draft);
      if (referenceTarget === 'append') {
        projectCheck(
          refs.length < REFERENCE_LIMITS.cards,
          'PROJECT_REFERENCE_COUNT',
        );
        referenceIndex = refs.length;
      } else {
        projectId(referenceTarget);
        referenceIndex = refs.findIndex((r) => r.id === referenceTarget);
        projectCheck(referenceIndex !== -1, 'PROJECT_NOT_FOUND');
      }
    }
    if (purpose === 'img2img') projectCheck(scene.draft.family === 'v5');
    if (isInpaintPurpose(purpose))
      projectCheck(scene.draft.model === 'nai-diffusion-3');
    const source = Uint8Array.from(value);
    const format = imageFormat(source);
    projectCheck(format);
    let upload: Buffer;
    let size: { width: number; height: number };
    try {
      if (format === 'png') validatePNGBytes(source);
      const decoded = sharp(Buffer.from(source), {
        limitInputPixels: REFERENCE_LIMITS.sourcePixels,
        animated: false,
      });
      const meta = await decoded.metadata();
      projectCheck(
        meta.format === format &&
          !!meta.width &&
          !!meta.height &&
          (meta.pages === undefined || meta.pages === 1),
      );
      const rotated = (meta.orientation ?? 0) >= 5;
      size =
        purpose !== 'reference'
          ? draftSize(scene.draft)
          : referenceSize(
              rotated ? meta.height! : meta.width!,
              rotated ? meta.width! : meta.height!,
            );
      // Upload is a separate centre-cropped derivative without PNG text chunks. Original bytes are retained unchanged.
      if (purpose === 'inpaintMask') {
        const original = scene.draft.inpaintSource;
        projectCheck(
          original &&
            format === 'png' &&
            meta.width === original.width &&
            meta.height === original.height &&
            size.width === original.width &&
            size.height === original.height &&
            !meta.orientation,
        );
        const pixels = await decoded
          .clone()
          .flatten({ background: '#000' })
          .greyscale()
          .threshold(128)
          .raw()
          .toBuffer();
        projectCheck(pixels.includes(255));
        upload = await sharp(pixels, { raw: { ...size, channels: 1 } })
          .png()
          .toBuffer();
      } else
        upload = await decoded
          .autoOrient()
          .resize({ ...size, fit: 'cover', position: 'centre' })
          .png()
          .toBuffer();
      validatePNGBytes(upload);
    } catch {
      throw new ProjectError('PROJECT_INPUT');
    }
    projectCheck(
      upload.length <= REFERENCE_LIMITS.uploadBytes,
      'PROJECT_IMAGE_TOO_LARGE',
    );
    projectCheck(
      this.manifests.readManifest(id).revision === revision,
      'PROJECT_CONFLICT',
    );
    projectCheck(
      !fs.existsSync(path.join(this.files.folder(id), 'write.lock')),
      'PROJECT_BUSY',
    );
    const asset: ReferenceAsset = {
      id: randomUUID(),
      ...(format !== 'png' ? { sourceFormat: format } : {}),
      sourceHash: hash(source),
      sourceBytes: source.length,
      uploadHash: hash(upload),
      uploadBytes: upload.length,
      ...size,
    };
    const provisional: WorkspaceProject = structuredClone(current.project);
    const target = provisional.scenes.find((s) => s.id === scene.id)!;
    if (inpaintScene) {
      projectCheck(isInpaintPurpose(purpose) && target);
      target.draft = structuredClone(inpaintScene.draft);
    }
    const { draft } = target;
    if (purpose === 'inpaintSource') delete draft.inpaintMask;
    if (isInpaintPurpose(purpose)) {
      if (purpose === 'inpaintSource') draft.inpaintSource = asset;
      else draft.inpaintMask = asset;
    } else if (purpose === 'img2img')
      draft.img2img = { ...asset, ...VARIATION_DEFAULTS };
    else {
      const references = sceneReferences(draft);
      references[referenceIndex] = {
        ...asset,
        role: 'character',
        strength: 1,
        preferSameOutfit: false,
      };
      setSceneReferences(draft, references);
    }
    projectCheck(remainingProjectBytes(provisional) >= 0, 'PROJECT_LIMIT');
    const folder = this.files.directory([id, 'references'], true);
    // Also bound orphan assets left by cancelled/unsaved imports. No automatic file deletion.
    const files = fs
      .readdirSync(folder)
      .filter((name) => /^[a-f0-9]{64}\.(?:png|webp|jpeg)$/.test(name));
    const missing = [
      [`${asset.sourceHash}.${format}`, source],
      [`${asset.uploadHash}.png`, upload],
    ].filter(([filename]) => !files.includes(filename as string));
    projectCheck(
      files.length + new Set(missing.map(([sha]) => sha)).size <= 360,
      'PROJECT_LIMIT',
    );
    const diskBytes = files.reduce((n, name) => {
      const st = fs.lstatSync(path.join(folder, name));
      projectCheck(st.isFile() && !st.isSymbolicLink(), 'PROJECT_CORRUPT');
      return n + st.size;
    }, 0);
    projectCheck(
      diskBytes +
        missing.reduce((n, [, bytes]) => n + (bytes as Uint8Array).length, 0) <=
        PROJECT_LIMITS.totalPNGBytes,
      'PROJECT_LIMIT',
    );
    immutable(
      path.join(folder, `${asset.sourceHash}.${format}`),
      source,
    );
    immutable(
      path.join(folder, `${asset.uploadHash}.png`),
      upload,
    );
    syncDirectory(folder);
    return asset;
  }
}
