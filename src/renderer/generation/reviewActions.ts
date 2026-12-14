import { tx } from '../../interfaceLanguage';
import type { ReviewSource } from '../../vibeReview';
import type { ProjectImage } from '../../workspaceProject';
import type { GenerationClient } from '../../workspaceGeneration';
import { scenesWithoutPicks } from './generationPresentation';

export type ReviewResult = Extract<ReviewSource, { kind: 'result' }>;

export function additionalPicks(selected: ProjectImage[], saved?: Set<string>) {
  return saved ? selected.filter(image => !saved.has(image.id)) : [];
}

export function reviewTargets(sources: ReviewResult[], images: ProjectImage[]) {
  const byId = new Map(images.map(image => [image.id, image]));
  const unique = new Map<string, ProjectImage>();
  for (const source of sources) {
    const image = byId.get(source.id);
    if (source.kind !== 'result' || !image || image.sha256 !== source.sha256)
      throw Error(tx('원본을 확인할 수 없습니다. 그림을 다시 선택하세요.'));
    unique.set(image.id, image);
  }
  return [...unique.values()];
}

// The queue accepts a uniform repeat count. Never silently round a mixed selection.
export function retakePlan(images: ProjectImage[], sceneIds: string[], count?: string) {
  const selected = new Map<string, Set<string>>();
  for (const image of images) {
    if (!sceneIds.includes(image.sceneId)) return undefined;
    const set = selected.get(image.sceneId) ?? new Set();
    set.add(image.id);
    selected.set(image.sceneId, set);
  }
  const ids = sceneIds.filter(id => selected.has(id));
  const sizes = new Set([...selected.values()].map(group => group.size));
  const repeats = count ?? (sizes.size === 1 ? String([...sizes][0]) : '');
  const n = Number(repeats);
  return { ids, repeats, total: ids.length && Number.isInteger(n) && n > 0 && n * ids.length <= 60
    ? n * ids.length : 0 };
}

export function unpickedTargets(selected: ProjectImage[], all: ProjectImage[], picks: Set<string>) {
  const missing = new Set(scenesWithoutPicks([...new Set(selected.map(i => i.sceneId))], all, picks));
  return selected.filter(image => missing.has(image.sceneId)).map(i => i.id);
}

export async function verifyReviewTargets(
  projectId: string, revision: string, images: ProjectImage[],
  client: Pick<GenerationClient, 'image'>, current: () => boolean,
) {
  let first: Uint8Array | undefined;
  for (const image of images) {
    if (!current()) throw Error(tx('프로젝트가 변경되었습니다.'));
    // The store checks revision, trash status and the PNG against its saved digest.
    const reply = await client.image(projectId, image.id, revision);
    if (!current()) throw Error(tx('프로젝트가 변경되었습니다.'));
    if (!reply.ok) throw Error(tx('원본을 확인할 수 없습니다. 그림을 다시 선택하세요.'));
    first ??= reply.value;
  }
  if (!first) throw Error(tx('원본을 확인할 수 없습니다. 그림을 다시 선택하세요.'));
  return first;
}
