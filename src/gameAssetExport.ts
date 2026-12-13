import { tx } from './interfaceLanguage';
import { emotionCuts } from './workspaceEmotionCuts';
import { PROJECT_LIMITS } from './workspaceProject';
import type { ProjectImage } from './workspaceProject';

export interface GameAssetRow {
  imageId: string;
  characterId: string;
  expressionId: string;
  variant: number;
}

const fields = ['imageId', 'characterId', 'expressionId', 'variant'];
const emotionByName = new Map<string, (typeof emotionCuts)[number]>(emotionCuts.map((cut) => [cut.name, cut]));

export function validExpectedEmotions(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= emotionCuts.length &&
    new Set(value).size === value.length &&
    Array.from(value).every((name) => emotionByName.has(name))
  );
}

export function missingGameAssetEmotions(
  rows: Pick<GameAssetRow, 'characterId' | 'expressionId'>[],
  expected: string[],
) {
  const targets = emotionCuts.filter((cut) => expected.includes(cut.name));
  const characters = new Map<string, Set<string>>();
  for (const row of rows) {
    const character = row.characterId.normalize('NFC');
    const present = characters.get(character) ?? new Set<string>();
    present.add(row.expressionId.normalize('NFC').toLowerCase());
    characters.set(character, present);
  }
  return Array.from(characters, ([character, present]) => ({
    character,
    missing: targets
      .filter(
        ({ name, assetId }) => !present.has(name) && !present.has(assetId),
      )
      .map((cut) => cut.name),
  }));
}

export function suggestedExpressionId(name: string, language: 'ko' | 'en') {
  const emotion = emotionByName.get(name.normalize('NFC'));
  return (language === 'ko' ? emotion?.name : emotion?.assetId) ?? '';
}

export function validAssetId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 96) return false;
  const id = value.normalize('NFC');
  return (
    /^[a-zA-Z0-9가-힣ㄱ-ㅎㅏ-ㅣ_-]{1,32}$/u.test(id) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id)
  );
}

export function gameAssetFilename(row: GameAssetRow): string {
  return `${row.characterId}_${row.expressionId}_${String(row.variant).padStart(2, '0')}.png`.normalize(
    'NFC',
  );
}

export function validateGameAssetRows(
  rows: GameAssetRow[],
  imageIds: string[],
): string | undefined {
  if (
    !Array.isArray(rows) ||
    !Array.isArray(imageIds) ||
    !rows.length ||
    rows.length > PROJECT_LIMITS.results ||
    rows.length !== imageIds.length
  ) {
    return tx('내보낼 이미지마다 파일 이름을 하나씩 지정해 주세요.');
  }
  const remaining = new Set(imageIds);
  const filenames = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const label = tx('{0}번째 이미지', index + 1);
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      Object.keys(row).length !== fields.length ||
      !fields.every((key) => Object.hasOwn(row, key)) ||
      typeof row.imageId !== 'string' ||
      !row.imageId.trim() ||
      !remaining.delete(row.imageId)
    ) {
      return tx('{0}가 선택한 결과와 일치하지 않습니다. 선택을 다시 확인해 주세요.', label);
    }
    for (const [name, id] of [
      [tx('캐릭터'), row.characterId],
      [tx('표정'), row.expressionId],
    ]) {
      if (!validAssetId(id)) {
        return tx('{0}의 {1} ID를 확인해 주세요. 한글·영문·숫자·밑줄·붙임표로 1~32자를 입력하고 Windows 예약어는 피하세요.', label, name);
      }
    }
    if (
      !Number.isInteger(row.variant) ||
      row.variant < 1 ||
      row.variant > 999
    ) {
      return tx('{0}의 변형 번호를 1~999 사이의 정수로 입력해 주세요.', label);
    }
    const filename = gameAssetFilename(row);
    if (new TextEncoder().encode(filename).length > 255)
      return tx('{0}의 파일 이름을 줄여 주세요.', label);
    const key = filename.toLowerCase();
    if (filenames.has(key))
      return tx('{0}의 파일 이름이 중복됩니다. ID나 변형 번호를 바꿔 주세요.', label);
    filenames.add(key);
  }
  return undefined;
}

export function initialGameAssetRows(
  images: ProjectImage[],
  scenes: { id: string; name: string }[],
): GameAssetRow[] {
  const names = new Map(scenes.map((s) => [s.id, s.name]));
  const variants = new Map<string, number>();
  return images.map((image) => {
    const title =
      names.get(image.sceneId) ??
      (image.origin === 'v3-pick' ? image.sourceScene : '');
    const segments = title.normalize('NFC').split(' · ');
    const cutName = segments.at(-1) ?? '';
    const expressionId = suggestedExpressionId(cutName, 'ko');
    // Recipe scenes with a character preset are named "recipe · character · cut".
    // A card ID is an internal key. Only suggest the readable name for one actor.
    const oneActor =
      !image.origin &&
      image.draft.characters.filter((c) => c.enabled && c.prompt.trim())
        .length === 1;
    const characterId =
      oneActor &&
      segments.length === 3 &&
      segments[0] &&
      cutName &&
      validAssetId(segments[1])
        ? segments[1]
        : '';
    const pair = JSON.stringify([characterId, expressionId]).toLowerCase();
    const variant = (variants.get(pair) ?? 0) + 1;
    variants.set(pair, variant);
    return { imageId: image.id, characterId, expressionId, variant };
  });
}
