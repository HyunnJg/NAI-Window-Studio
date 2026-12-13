import { tx } from '../../interfaceLanguage';
import { useState } from 'react';
import type { PromptPreset } from '../../promptLibrary';
import { emotionCuts } from '../../workspaceEmotionCuts';
import type { SceneRecipe } from '../generation/sceneRecipe';
import type { RecipeSource } from './RecipeSourceSummary';
import RecipeSourceSummary from './RecipeSourceSummary';

export default function MissingExpressionDraft({
  base,
  coverage,
  presets,
  onDraft,
}: {
  base: RecipeSource;
  coverage: { character: string; missing: string[] }[];
  presets: PromptPreset[];
  onDraft: (draft: SceneRecipe) => void;
}) {
  const [choices, setChoices] = useState(new Map<string, string>());
  const [copied, setCopied] = useState('');
  const [open, setOpen] = useState(false);
  const count = coverage.reduce((sum, row) => sum + row.missing.length, 0);
  if (!count) return null;
  if (count > 60)
    return (
      <p>{tx('누락 {0}컷 · 한 번에 60컷까지 준비할 수 있습니다. 목표 표정이나 선별 범위를 줄이세요.', count)}</p>
    );
  const actors = presets.filter(
    (p) => !p.deleted && p.kind === 'character' && p.prompt.trim(),
  );
  const mappings = coverage
    .filter((row) => row.missing.length)
    .map((row) => {
      const matches = actors.filter(
        (p) => p.name.normalize('NFC') === row.character,
      );
      const id =
        choices.get(row.character) ??
        (matches.length === 1 ? matches[0].id : '');
      return { ...row, id: actors.some((p) => p.id === id) ? id : '' };
    });
  const ids = mappings.map((row) => row.id);
  const signature = JSON.stringify(mappings);
  return (
    <details
      className="missing-expression-draft"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{tx('보충 촬영 초안 · {0}컷', count)}</summary>
      <RecipeSourceSummary {...base} />
      <p>{tx('각 인물에 사용할 캐릭터 프리셋을 확인하세요. 누락 표정당 한 컷을 준비하며, 인물별 참조는 조합에서 바꿀 수 있습니다.')}</p>
      {open &&
        mappings.map(({ character, missing, id }) => (
          <label key={character}>
            {character} · {missing.join(', ')}
            <select
              value={id}
              onChange={(e) =>
                setChoices(new Map(choices).set(character, e.target.value))
              }
            >
              <option value="">{tx('캐릭터 프리셋 선택')}</option>
              {actors.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.prompt.slice(0, 48)}
                </option>
              ))}
            </select>
          </label>
        ))}
      {!actors.length && (
        <p>{tx('프롬프트 라이브러리에 캐릭터 프리셋을 먼저 저장하세요.')}</p>
      )}
      <p>{tx('복사하면 편집 중인 조합이 이 초안으로 바뀝니다. 조합에서 되돌릴 수 있습니다.')}</p>
      <button
        type="button"
        data-testid="copy-missing-recipe"
        disabled={ids.includes('') || copied === signature}
        onClick={() => {
          const situations = mappings.flatMap(({ character, id, missing }) =>
            emotionCuts
              .filter((cut) => missing.includes(cut.name))
              .map((cut) => ({
                characterId: id,
                assetCharacterId: character,
                name: cut.name,
                emotion: cut.emotion,
                setting: '',
                cutMode: 'append' as const,
              })),
          );
          onDraft({
            name: '보충 촬영',
            styleId: '',
            characterIds: [...new Set(ids)],
            situations,
          });
          setCopied(signature);
        }}
      >{tx('조합으로 초안 복사')}</button>
      {copied === signature && (
        <p role="status">{tx('초안 {0}컷을 복사했습니다. ZIP을 저장하거나 창을 닫은 뒤 ‘조합으로 예약’에서 확인하세요.', count)}</p>
      )}
    </details>
  );
}
