import type { ProjectImage } from './workspaceProject';
import { convertedFilename } from './imageConversion';

export interface NamingContext {
  recipe: string;
  preset: string;
  situation: string;
  number: number;
}
export const nameRules = {
  default: '기본 파일명',
  scene: '씬 이름 + 컷 번호',
  recipe: '조합 + 상황 번호·이름 + 컷 번호',
  preset: '프리셋 + 상황 번호·이름 + 컷 번호',
} as const;
export type NameRule = keyof typeof nameRules;
export function validNameRule(value: unknown): value is NameRule {
  return typeof value === 'string' && Object.hasOwn(nameRules, value);
}

export function resultFilenames(
  images: readonly ProjectImage[],
  scenes: readonly { id: string; name: string }[],
  rule: Exclude<NameRule, 'default'>,
) {
  const result = new Map<string, string>();
  const used = new Set<string>();
  const names = new Map(scenes.map((s) => [s.id, s.name]));
  for (const image of images) {
    const context = !image.origin ? image.naming : undefined;
    const scene =
      names.get(image.sceneId) ||
      (image.origin === 'v3-pick' ? image.sourceScene : '씬');
    const prefix = rule === 'scene' ? scene : context?.[rule] || scene;
    const parts = [prefix];
    if (rule !== 'scene' && context?.number)
      parts.push(String(context.number).padStart(2, '0'), context.situation);
    const sequence = context ? String(context.shot).padStart(2, '0') : image.id;
    const stem = convertedFilename(
      parts.filter(Boolean).join('_') + '.png',
      'png',
    )
      .slice(0, -4)
      .slice(0, 78);
    let filename = stem + '_' + sequence + '.png';
    if (used.has(filename.toLowerCase()))
      filename = stem + '_' + image.id + '.png';
    used.add(filename.toLowerCase());
    result.set(image.id, filename);
  }
  return result;
}
