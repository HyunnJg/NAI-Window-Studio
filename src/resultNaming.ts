import { tx } from './interfaceLanguage';
import type { ProjectImage } from './workspaceProject';
import { convertedFilename, filenamePrefix } from './imageConversion';

export interface ResultNameSource {
  images: readonly ProjectImage[];
  scenes: readonly { id: string; name: string }[];
}

export interface NamingContext {
  recipe: string;
  preset: string;
  situation: string;
  number: number;
}
export const nameRules = {
  get default() { return tx('기본 파일명'); },
  get scene() { return tx('저장된 씬 이름 + 컷 번호'); },
  get recipe() { return tx('조합 + 상황 번호·이름 + 컷 번호'); },
  get preset() { return tx('프리셋 + 상황 번호·이름 + 컷 번호'); },
} as const;
export type NameRule = keyof typeof nameRules;
export function validNameRule(value: unknown): value is NameRule {
  return typeof value === 'string' && Object.hasOwn(nameRules, value);
}

export function resultFilenames(
  images: ResultNameSource['images'],
  scenes: ResultNameSource['scenes'],
  rule: Exclude<NameRule, 'default'>,
) {
  const result = new Map<string, string>();
  const used = new Set<string>();
  const names = new Map(scenes.map((s) => [s.id, s.name]));
  const ordinaryCounts = new Map<string, number>();
  const legacyEditCounts = new Map<string, number>();
  for (const image of images) {
    const context = !image.origin ? image.naming : undefined;
    const scene =
      names.get(image.sceneId) ||
      (image.origin === 'v3-pick' ? image.sourceScene : '씬');
    const prefix = rule === 'scene' ? scene : context?.[rule] || scene;
    const parts = [prefix];
    if (rule !== 'scene' && context?.number)
      parts.push(String(context.number).padStart(2, '0'), context.situation);
    let sequence = context ? String(context.shot).padStart(2, '0') : image.id;
    if (rule === 'scene') {
      if (image.origin === 'edited') {
        const number = image.editNumber ?? (legacyEditCounts.get(image.sceneId) ?? 0) + 1;
        if (image.editNumber === undefined) legacyEditCounts.set(image.sceneId, number);
        sequence = '편집_' + String(number).padStart(2, '0');
      } else {
        const group = image.origin === 'v3-pick' ? image.sceneId + '/' + image.sourceScene : image.sceneId;
        const number = context?.shot ?? (ordinaryCounts.get(group) ?? 0) + 1;
        ordinaryCounts.set(group, Math.max(number, ordinaryCounts.get(group) ?? 0));
        sequence = String(number).padStart(2, '0');
      }
    }
    // Leave room for the full result ID in case two sanitized names collide.
    const stem = filenamePrefix(convertedFilename(parts.filter(Boolean).join('_') + '.png', 'png').slice(0, -4), 78, 202);
    let filename = stem + '_' + sequence + '.png';
    if (used.has(filename.toLowerCase()))
      filename = stem + '_' + image.id + '.png';
    used.add(filename.toLowerCase());
    result.set(image.id, filename);
  }
  return result;
}
