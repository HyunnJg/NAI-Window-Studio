import { tx } from '../../interfaceLanguage';
import type { PromptPreset } from '../../promptLibrary';
import type { RecipeScope, SceneRecipe } from '../generation/sceneRecipe';

interface Props {
  recipe: SceneRecipe;
  presets: PromptPreset[];
  scope?: RecipeScope;
  onChange: (value?: RecipeScope) => void;
}

export default function RecipeScopePicker({
  recipe,
  presets,
  scope,
  onChange,
}: Props) {
  const cuts = recipe.situations
    .map((row, index) => ({
      row,
      index,
      label: `${index + 1}. ${row.name || tx('이름 없는 컷')}`,
    }))
    .filter(({ row }) => row.included !== false);
  if (recipe.characterIds.length <= 1 && cuts.length <= 1) return null;
  const actors = recipe.characterIds.map((id, index) => ({
    id,
    label: `${index + 1}. ${presets.find((p) => p.id === id)?.name ?? tx('찾을 수 없는 인물')}`,
  }));
  const available = cuts.filter(
    ({ row }) =>
      !scope?.characterId ||
      !row.characterId ||
      row.characterId === scope.characterId,
  );
  const selectedCut = available.find((cut) => cut.index === scope?.cutIndex);
  const selectedActor = actors.find((actor) => actor.id === scope?.characterId);
  const label = [selectedActor?.label, selectedCut?.label]
    .filter(Boolean)
    .join(' · ');

  return (
    <details className="recipe-scope" data-testid="recipe-scope">
      <summary>{tx('이번 예약 범위 · ')}{label || tx('전체')}</summary>
      {actors.length > 1 && (
        <label>{tx('촬영할 인물')}<select
            value={scope?.characterId ?? ''}
            onChange={(event) =>
              onChange({
                ...scope,
                characterId: event.target.value || undefined,
              })
            }
          >
            <option value="">{tx('전체 인물')}</option>
            {actors.map((actor) => (
              <option
                key={actor.id}
                value={actor.id}
                disabled={
                  !(selectedCut ? [selectedCut] : cuts).some(
                    ({ row }) =>
                      !row.characterId || row.characterId === actor.id,
                  )
                }
              >
                {actor.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {cuts.length > 1 && (
        <label>{tx('촬영할 컷')}<select
            value={scope?.cutIndex ?? ''}
            onChange={(event) =>
              onChange({
                ...scope,
                cutIndex:
                  event.target.value === ''
                    ? undefined
                    : Number(event.target.value),
              })
            }
          >
            <option value="">{tx('전체 컷')}</option>
            {available.map((cut) => (
              <option key={cut.index} value={cut.index}>
                {cut.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {label && (
        <button type="button" onClick={() => onChange()}>{tx('전체 범위로')}</button>
      )}
    </details>
  );
}
