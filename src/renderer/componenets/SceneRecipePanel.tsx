/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import type { OpenShotPreview } from '../generation/shotPreview';
import type { OpenVibeTools } from '../generation/workspaceTools';
import { createPortal } from 'react-dom';
import { useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { Ref } from 'react';
import { interfaceLanguage, tx } from '../../interfaceLanguage';
import { PROJECT_LIMITS } from '../../workspaceProject';
import EmotionPicker from './EmotionPicker';
import RecipeCutActions from './RecipeCutActions';
import RecipeAssistant from './RecipeAssistant';
import useAnswerUndo from '../generation/useAnswerUndo';
import RecipeScopePicker from './RecipeScopePicker';
import RecipeSourceSummary from './RecipeSourceSummary';
import { characterLimit } from '../../workspaceCatalog';
import {
  sceneReferences,
  REFERENCE_ANLAS,
  REFERENCE_ROLES,
} from '../../workspaceReference';
import type { PromptPreset } from '../../promptLibrary';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import { changeRecipeShelf, readRecipeShelf, readRecipes, writeRecipes } from '../generation/savedRecipes';
import {
  blankRecipe,
  appendSuggestedCuts,
  reviseCut,
  recipeHasPlaceholder,
  previewRecipe,
  validRecipe,
  validCutStrength,
  cutParagraphStart,
  recipeJobs,
  recipeReferenceChoices,
  recipeReferences,
  resolveCutActor,
  SceneRecipe,
  type RecipeReferenceChoice,
  type RecipeScope,
} from '../generation/sceneRecipe';

function withSceneIds(scenes: WorkspaceScene[]) {
  return scenes.map((scene) => ({ ...scene, id: crypto.randomUUID() }));
}

function referenceLabel(choice: RecipeReferenceChoice | undefined) {
  if (!choice) return tx('찾을 수 없는 참조');
  const { sceneLabel, cardNumber, card } = choice;
  return tx('{0} · 참조 {1} · {2} · 강도 {3}', sceneLabel, cardNumber, REFERENCE_ROLES[card.role], card.strength);
}

export interface RecipeBrowserControls {
  open: (items: SceneRecipe[], index: number) => void;
  refresh: (items: SceneRecipe[]) => void;
}
export default function SceneRecipePanel({
  browserControls,
  manage,
  onManage,
  draftReceiver,
  usageReader,
  presets,
  base,
  baseLabel,
  repeats: repeatsText,
  onRepeats,
  offline,
  vibeOpen,
  openVibeTools,
  onRevisePrompt,
  onVibeClose,
  onSettings,
  onReveal,
  sources,
  disabled,
  canPrepare,
  onPreview,
  onCreate,
}: {
  browserControls?: Ref<RecipeBrowserControls>;
  manage: HTMLElement | null;
  onManage: () => void;
  usageReader?: Ref<(token: string) => string[]>;
  draftReceiver: Ref<(draft: SceneRecipe) => void>;
  presets: PromptPreset[];
  base: WorkspaceScene;
  baseLabel: string;
  sources: WorkspaceScene[];
  canPrepare: boolean;
  repeats: string;
  onRepeats: (count: string) => void;
  offline: boolean;
  vibeOpen: boolean;
  openVibeTools: OpenVibeTools;
  onRevisePrompt: (prompt: string) => void;
  onVibeClose: () => void;
  onSettings: () => void;
  onReveal: () => void;
  disabled: boolean;
  onPreview: OpenShotPreview;
  onCreate: (scenes: WorkspaceScene[], count?: number) => void;
}) {
  const repeats = Number(repeatsText);
  const validRepeats = Number.isInteger(repeats) && repeats >= 1 && repeats <= 60;
  const [recipe, setCurrentRecipe] = useState(blankRecipe);
  const [emotions, setEmotions] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const [deleteName, setDeleteName] = useState('');
  const { latest: applied, remember: setApplied, undo: undoAnswer } = useAnswerUndo<SceneRecipe, {
    before: SceneRecipe;
    after: SceneRecipe;
    beforeRepeats: string;
    afterRepeats: string;
    beforeStorageName?: string;
    revised?: boolean;
  }>(recipe, base.id);
  const [storageName, setStorageName] = useState('');
  const [saved, setSaved] = useState<SceneRecipe[]>(() => {
    try {
      return readRecipes();
    } catch {
      return [];
    }
  });
  const [scope, setScope] = useState<RecipeScope>();
  const isStored = saved.includes(recipe);
  const [error, setError] = useState('');
  const setRecipe = (next: SceneRecipe) => {
    setCurrentRecipe(next);
    setScope(undefined);
  };
  const loadRecipe = (item?: SceneRecipe) => {
    setRecipe(item ?? blankRecipe());
    setStorageName(item?.name ?? '');
    setDeleteName('');
    setEmotions([]);
    setApplied(undefined);
    setLoaded(n => n + 1);
    setError('');
  };
  useImperativeHandle(browserControls, () => ({
    open(items, index) {
      setSaved(items);
      loadRecipe(items[index]);
    },
    refresh(items) {
      setSaved(items);
      const match = items.find(r => r.name === storageName);
      if (!match) {
        setStorageName('');
        setScope(undefined);
      } else if (saved.includes(recipe)) setRecipe(match);
    },
  }));
  useImperativeHandle(usageReader, () => (token: string) => {
    const uses = (r: SceneRecipe) => r.situations.some(row => row.setting.includes(token) || row.emotion.includes(token));
    return [...(uses(recipe) ? [tx('편집 중인 조합')] : []), ...saved.filter(uses).map(r => r.name)];
  }, [recipe, saved]);
  useImperativeHandle(draftReceiver, () => (next: SceneRecipe) => {
    setApplied({
      before: recipe,
      after: next,
      beforeRepeats: repeatsText,
      afterRepeats: '1',
      beforeStorageName: storageName,
    });
    setRecipe(next);
    setEmotions([]);
    setLoaded((n) => n + 1);
    setError('');
    setStorageName('');
    setDeleteName('');
    onRepeats('1');
    onReveal();
    panel.current?.scrollIntoView({ block: 'nearest' });
  });
  const edit = (data: Partial<SceneRecipe>) => {
    setRecipe({ ...recipe, ...data });
    setError('');
  };
  const visible = presets.filter((p) => !p.deleted);
  type Row = SceneRecipe['situations'][number];
  const editRow = (index: number, patch: Partial<Row>) =>
    edit({
      situations: recipe.situations.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    });
  const addCut = () => {
    const row: Row = { name: '', setting: '', emotion: '', cutMode: 'append' };
    const empty = recipeHasPlaceholder(recipe.situations);
    edit({ situations: empty ? [row] : [...recipe.situations, row] });
  };
  const actors = base.draft.characters.filter(
    (c) => c.enabled && c.prompt.trim(),
  );
  const currentActor = resolveCutActor(actors, recipe.cutActorId);
  const useActor =
    !!characterLimit(base.draft) &&
    !!(recipe.characterIds.length || actors.length);
  const styleName = visible.find((p) => p.id === recipe.styleId)?.name ?? '';
  const characterLabels = visible
    .filter((p) => recipe.characterIds.includes(p.id))
    .map(({ id, name }) => ({ id, name }));
  let sourcePrompt = currentActor?.prompt;
  if (recipe.characterIds.length) {
    sourcePrompt =
      recipe.characterIds.length === 1
        ? visible.find(
            (p) => p.kind === 'character' && p.id === recipe.characterIds[0],
          )?.prompt
        : undefined;
  }
  const start = sourcePrompt ? cutParagraphStart(sourcePrompt) : undefined;
  const jobs = recipeJobs(recipe, scope);
  const count = jobs.length;
  const language = interfaceLanguage();
  const preview = useMemo<
    { scenes?: WorkspaceScene[]; added?: number; error?: string } | undefined
  >(() => {
    if (!count || count > 60) return undefined;
    try {
      return previewRecipe(recipe, base, presets, sources, scope);
    } catch (e) {
      return { error: (e as Error).message };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tx reads the current language indirectly.
  }, [count, recipe, base, presets, sources, scope, language]);
  const remaining = PROJECT_LIMITS.scenes - sources.length;
  const exceedsCapacity =
    preview?.added !== undefined && preview.added > remaining;
  const references = recipeReferenceChoices(sources);
  const currentCards = sceneReferences(base.draft);
  const jobCards = jobs.map(({ characterId }) =>
    recipeReferences(
      currentCards,
      recipe.referenceByCharacter?.[characterId],
      references,
    ),
  );
  const missingReference = jobCards.some((cards) => !cards);
  const refCount = jobCards.reduce((n, cards) => n + (cards?.length ?? 0), 0);
  const save = () => {
    try {
      if (!validRecipe(recipe)) {
        setError(tx('조합 입력과 컷의 I2I 강도(0~1)를 확인하세요.'));
        return;
      }
      const items = readRecipes().filter((r) => r.name !== recipe.name);
      items.push(recipe);
      writeRecipes(items);
      setSaved(items);
      setStorageName(recipe.name);
      setDeleteName('');
      setError('');
    } catch {
      setError(tx('조합을 저장할 수 없습니다.'));
    }
  };
  const recipeSelector = (
    <label>{tx('저장한 조합')}<select
        value={saved.includes(recipe) ? storageName : ''}
        onChange={(e) => {
          const r = saved.find((s) => s.name === e.target.value);
          loadRecipe(r);
        }}
      >
        <option value="" disabled>
          {recipe.name ? tx('편집 중 · {0}', recipe.name) : tx('현재 조합')}
        </option>
        <option value=" ">{tx('새 조합')}</option>
        {saved.map((r) => (
          <option key={r.name}>{r.name}</option>
        ))}
      </select>
    </label>
  );
  const undo = applied && (
    <button
      type="button"
      data-testid="undo-recipe-answer"
      disabled={disabled}
      onClick={() => undoAnswer(() => {
        if (applied.revised) setCurrentRecipe(applied.before);
        else setRecipe(applied.before);
        if (applied.beforeStorageName !== undefined)
          setStorageName(applied.beforeStorageName);
        if (applied.beforeRepeats !== applied.afterRepeats && repeatsText === applied.afterRepeats)
          onRepeats(applied.beforeRepeats);
        setError('');
      })}
    >
      {applied.revised ? tx('컷 수정 되돌리기') : applied.beforeStorageName !== undefined
        ? tx('이전 조합으로 되돌리기')
        : tx('방금 추가한 컷 되돌리기')}
    </button>
  );
  const selectedRows = new Set(jobs.map(job => job.index));
  const includedCuts = recipe.situations.filter((_, index) => selectedRows.has(index));
  const cutNames = includedCuts
    .slice(0, 3)
    .map((row) => row.name || tx('이름 없는 컷'));
  const editor = manage && (
    <section
      className="workspace-saved-presets"
      data-testid="scene-recipe-editor"
      aria-label={tx('조합 편집')}
    >
      <fieldset disabled={disabled}>
        {recipeSelector}
        {storageName && (
          <button
            type="button"
            data-testid="delete-recipe"
            onClick={() => setDeleteName(storageName)}
          >{tx('저장한 조합 삭제')}</button>
        )}
        {deleteName && (
          <div role="group" aria-label={tx('조합 삭제 확인')}>
            <p>{tx('‘{0}’을 영구 삭제할까요?', deleteName)}</p>
            <button type="button" onClick={() => setDeleteName('')}>{tx('취소')}</button>
            <button
              type="button"
              onClick={() => {
                try {
                  const shelf = readRecipeShelf();
                  const index = shelf.active.findIndex(r => r.name === deleteName);
                  setSaved(changeRecipeShelf(shelf, [index], 'delete-active').active);
                  setScope(undefined);
                  setStorageName('');
                  setDeleteName('');
                  setError('');
                } catch {
                  setError(tx('조합을 삭제할 수 없습니다.'));
                }
              }}
            >{tx('삭제 확인')}</button>
          </div>
        )}
        <label>{tx('조합 이름')}<input
            maxLength={120}
            value={recipe.name}
            onChange={(e) => edit({ name: e.target.value })}
          />
        </label>
        <label>{tx('공통 화풍')}<select
            value={recipe.styleId}
            onChange={(e) => edit({ styleId: e.target.value })}
          >
            <option value="">{tx('현재 씬의 메인 입력')}</option>
            {visible
              .filter((p) => p.kind === 'main')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        <fieldset>
          <legend>{tx('교대로 사용할 캐릭터')}</legend>
          {visible
            .filter((p) => p.kind === 'character')
            .map((p) => (
              <label key={p.id}>
                <input
                  type="checkbox"
                  checked={recipe.characterIds.includes(p.id)}
                  onChange={(e) => {
                    const ids = e.target.checked
                      ? [...recipe.characterIds, p.id]
                      : recipe.characterIds.filter((id) => id !== p.id);
                    const refs = { ...recipe.referenceByCharacter };
                    if (!ids.includes(p.id)) delete refs[p.id];
                    edit({
                      characterIds: ids,
                      referenceByCharacter: refs,
                      situations: recipe.situations.map((row) =>
                        row.characterId === p.id && !ids.includes(p.id)
                          ? {
                              ...row,
                              characterId: '',
                              assetCharacterId: undefined,
                            }
                          : row,
                      ),
                    });
                  }}
                />
                {p.name}
              </label>
            ))}
        </fieldset>
        {recipe.characterIds.length > 0 && references.size > 0 && (
          <p>{tx('인물별 카드는 첫 참조를 대신합니다. 두 번째부터는 중복 없이 이어 씁니다.')}</p>
        )}
        {(references.size > 0 ||
          Object.keys(recipe.referenceByCharacter ?? {}).length > 0) &&
          recipe.characterIds.map((id) => (
            <label key={id}>
              {visible.find((p) => p.id === id)?.name}{tx(' 첫 참조')}<select
                value={recipe.referenceByCharacter?.[id] ?? ''}
                onChange={(e) =>
                  edit({
                    referenceByCharacter: {
                      ...recipe.referenceByCharacter,
                      [id]: e.target.value,
                    },
                  })
                }
              >
                <option value="">{tx('현재 씬과 같게')}</option>
                <option value="none">{tx('모든 참조 끄기')}</option>
                {recipe.referenceByCharacter?.[id] &&
                  recipe.referenceByCharacter[id] !== 'none' &&
                  !references.has(recipe.referenceByCharacter[id]) && (
                    <option value={recipe.referenceByCharacter[id]}>
                      {referenceLabel(
                        [...references.values()].find(
                          ({ card }) =>
                            card.id === recipe.referenceByCharacter?.[id],
                        ),
                      )}
                    </option>
                  )}
                {[...references].map(([ref, choice]) => (
                  <option value={ref} key={ref}>
                    {referenceLabel(choice)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        {!recipe.characterIds.length &&
          (actors.length > 1 || !!recipe.cutActorId) && (
            <label>{tx('컷을 적용할 현재 씬의 카드')}<select
                data-testid="recipe-actor-target"
                value={recipe.cutActorId ?? ''}
                onChange={(e) => edit({ cutActorId: e.target.value })}
              >
                <option value="">
                  {actors.length === 1 ? tx('활성 카드 사용') : tx('카드 선택')}
                </option>
                {actors.map((c) => (
                  <option key={c.id} value={c.id}>{tx('캐릭터 {0} ·', base.draft.characters.indexOf(c) + 1)}{' '}
                    {c.prompt.split('\n')[0].slice(0, 70)}
                  </option>
                ))}
              </select>
            </label>
          )}
        <EmotionPicker
          testId="emotion-cuts"
          label={
            useActor
              ? tx('캐릭터 카드에 추가할 감정')
              : tx('메인 프롬프트에 추가할 감정')
          }
          selected={emotions}
          onSelect={setEmotions}
          renderActions={(selected) => (
            <RecipeCutActions
              onPreview={onPreview}
              key={JSON.stringify([loaded, base.id])}
              emotions={selected}
              recipe={recipe}
              useActor={useActor}
              base={base}
              presets={presets}
              sources={sources}
              canPrepare={canPrepare}
              onCommit={(next, scenes) => {
                setApplied({
                  before: recipe,
                  after: next,
                  beforeRepeats: repeatsText,
                  afterRepeats: scenes ? '1' : repeatsText,
                });
                setRecipe(next);
                setEmotions([]);
                setError('');
                if (scenes) {
                  onRepeats('1');
                  onCreate(withSceneIds(scenes), 1);
                }
              }}
            />
          )}
        />
        {recipe.situations.map((row, i) => (
          // Rows are controlled inputs with no component-local state.
          // eslint-disable-next-line react/no-array-index-key
          <fieldset key={i}>
            {row.assetCharacterId && (
              <small>{tx('게임 자산 인물 ID · {0}', row.assetCharacterId)}</small>
            )}
            <legend>
              {row.cutMode ? tx('캐릭터 컷') : tx('상황')} {i + 1}
            </legend>
            <button
              type="button"
              data-testid="remove-recipe-row"
              disabled={recipeHasPlaceholder(recipe.situations)}
              onClick={() =>
                edit({
                  situations:
                    recipe.situations.length === 1
                      ? blankRecipe().situations
                      : recipe.situations.filter((_, j) => j !== i),
                })
              }
            >
              {row.cutMode ? tx('컷 제거') : tx('상황 제거')}
            </button>
            <label>
              <input
                type="checkbox"
                checked={row.included !== false}
                onChange={(e) => editRow(i, { included: e.target.checked })}
              />{tx('이번 예약에 포함')}</label>
            {(['name', 'setting', 'emotion'] as const)
              .filter((key) => !row.cutMode || key !== 'emotion')
              .map((key) => (
                <label key={key}>
                  {
                    {
                      name: tx('이름'),
                      setting: tx('메인 입력에 추가'),
                      emotion: tx('표정·감정'),
                    }[key]
                  }
                  <input
                    maxLength={key === 'name' ? 120 : 4096}
                    value={row[key]}
                    onChange={(e) => editRow(i, { [key]: e.target.value })}
                  />
                </label>
              ))}
            {row.cutMode && (
              <>
                <label>{tx('캐릭터 프롬프트 적용 방식')}<select
                    value={row.cutMode}
                    onChange={(e) =>
                      editRow(i, {
                        cutMode: e.target.value as Row['cutMode'],
                      })
                    }
                  >
                    <option value="append">{tx('외형·복장 뒤에 문단 추가')}</option>
                    <option value="replace">{tx('마지막 문단만 교체')}</option>
                  </select>
                </label>
                {row.cutMode === 'replace' && (
                  <small>{tx('빈 줄로 구분한 마지막 문단을 교체합니다.')}</small>
                )}
                <label>{tx('컷 문단')}<textarea
                    rows={4}
                    maxLength={4096}
                    value={row.emotion}
                    placeholder={tx('표정, 손동작, 구도, 배경, 소품')}
                    onChange={(e) => editRow(i, { emotion: e.target.value })}
                  />
                </label>
                {sourcePrompt && start !== undefined && !row.emotion && (
                  <button
                    type="button"
                    onClick={() =>
                      editRow(i, {
                        emotion: sourcePrompt.slice(start).trimEnd(),
                        cutMode: 'replace',
                      })
                    }
                    data-testid="capture-cut"
                    disabled={sourcePrompt.slice(start).trimEnd().length > 4096}
                  >{tx('카드의 마지막 문단 가져오기')}</button>
                )}
                {(base.draft.img2img || row.img2imgStrength) && (
                  <label>{tx('이 컷의 I2I 강도 (0~1)')}<input
                      type="text"
                      inputMode="decimal"
                      maxLength={16}
                      placeholder={tx('씬 설정 사용 ({0})', base.draft.img2img?.strength ?? tx('원본 없음'))}
                      value={row.img2imgStrength ?? ''}
                      aria-invalid={
                        !validCutStrength(row.img2imgStrength ?? '')
                      }
                      onChange={(e) =>
                        editRow(i, { img2imgStrength: e.target.value })
                      }
                    />
                  </label>
                )}
              </>
            )}
            {recipe.characterIds.length > 1 && (
              <label>{tx('대상')}<select
                  value={row.characterId ?? ''}
                  onChange={(e) =>
                    edit({
                      situations: recipe.situations.map((r, j) =>
                        i === j
                          ? {
                              ...r,
                              characterId: e.target.value,
                              assetCharacterId: undefined,
                            }
                          : r,
                      ),
                    })
                  }
                >
                  <option value="">{tx('선택한 캐릭터 모두')}</option>
                  {recipe.characterIds.map((id) => (
                    <option key={id} value={id}>
                      {visible.find((p) => p.id === id)?.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>
        ))}
        <button
          type="button"
          disabled={recipe.situations.length >= 60}
          onClick={() =>
            edit({
              situations: [
                ...recipe.situations,
                { name: '', setting: '', emotion: '' },
              ],
            })
          }
        >{tx('상황 추가')}</button>
        <button
          type="button"
          disabled={recipe.situations.length >= 60}
          data-testid="add-recipe-cut"
          onClick={addCut}
        >{tx('캐릭터 컷 추가')}</button>
        <button
          data-testid="save-recipe"
          type="button"
          disabled={!recipe.name.trim()}
          onClick={save}
        >{tx('조합 저장')}</button>
        {undo}
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </section>
  );
  const reviewRecipe = () => {
    try {
      if (!preview?.scenes || exceedsCapacity) return;
      onCreate(withSceneIds(preview.scenes));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const validPreview = preview?.scenes && !missingReference && validRepeats && count * repeats <= 60;
  return (
    <section
      ref={panel}
      className="workspace-saved-presets"
      data-testid="scene-recipe"
      aria-label={tx('조합으로 예약')}
    >
      <div className="shot-heading">
        <h3>{tx('조합으로 예약')}</h3>
        <button type="button" className="shot-preview-open" data-testid="preview-recipe"
          disabled={disabled || !validPreview}
          onClick={() => preview?.scenes && onPreview({ recipe: preview.scenes }, repeats, reviewRecipe)}
        >{tx('미리보기')}</button>
      </div>
      <fieldset disabled={disabled}>
        {recipeSelector}
        {(isStored || scope) && <RecipeScopePicker recipe={recipe} presets={visible} scope={scope}
          onChange={setScope} />}
        <RecipeSourceSummary label={baseLabel} draft={base.draft} />
        <p>{tx('포함한 컷 {0}개', includedCuts.length)}{!recipeHasPlaceholder(recipe.situations) &&
            cutNames.length > 0 &&
            ` · ${cutNames.join(', ')}${includedCuts.length > cutNames.length ? tx(' 외') : ''}`}
        </p>
        <button type="button" data-testid="manage-recipe" onClick={onManage}>{tx('조합 편집')}</button>
        {undo}
        <label htmlFor="recipe-repeats">{tx('씬마다 생성할 장수')}<input id="recipe-repeats" type="number" min="1" max="60"
            value={repeatsText} onChange={(event) => onRepeats(event.target.value)} />
        </label>
        <p>
          {validRepeats ? tx('{0}씬 × {1}회 · {2}장', count, repeats, count * repeats) : tx('씬마다 1~60 사이의 정수를 입력하세요.')}
          {validRepeats && !missingReference &&
            refCount > 0 &&
            tx(' · 참조 추가분 {0} Anlas', REFERENCE_ANLAS * refCount * repeats)}
          {missingReference &&
            tx(' · 찾을 수 없는 참조가 있습니다. 사용할 이미지를 다시 선택하세요.')}
          {validRepeats && count * repeats > 60 &&
            tx(' · 한 번에 60장까지 예약할 수 있습니다. 감정·인물 또는 반복 횟수를 줄이세요.')}
        </p>
        {preview?.added !== undefined && (
          <p data-testid="recipe-scene-counts">{tx('새 씬 {0}개 · 기존 씬 {1}개 재사용', preview.added, count - preview.added)}{exceedsCapacity
              ? tx(' · 남은 씬 자리는 {0}개입니다. 조합을 줄이거나 씬을 정리하세요.', remaining)
              : preview.added > 0 &&
                tx(' · 예약 검토를 열면 새 씬을 저장합니다. 전송을 취소해도 씬은 남습니다.')}
          </p>
        )}
        {preview?.error && <p role="alert">{preview.error}</p>}
        <button
          aria-describedby={offline ? 'offline-recipe-hint' : undefined}
          data-testid="prepare-recipe"
          type="button"
          disabled={!canPrepare || !validPreview || exceedsCapacity}
          onClick={reviewRecipe}
        >
          {(scope?.characterId || scope?.cutIndex !== undefined) && tx('선택 범위 · ')}
          {validRepeats ? tx('{0}장 예약 검토', count * repeats) : tx('예약 검토')}</button>
        {offline && <p id="offline-recipe-hint">{tx('예약하려면 설정 → API 관리에서 온라인 모드로 전환하세요.')}</p>}
        {!manage && error && <p role="alert">{error}</p>}
      </fieldset>
      {manage && createPortal(editor, manage)}
      {vibeOpen &&
        createPortal(
          <RecipeAssistant
            scenes={sources}
            openTools={openVibeTools}
            key={JSON.stringify([
              loaded,
              base.id,
              recipe.styleId,
              recipe.characterIds,
              recipe.cutActorId,
              styleName,
              characterLabels,
            ])}
            disabled={disabled}
            onClose={onVibeClose}
            onSettings={onSettings}
            style={styleName}
            characters={characterLabels}
            scene={base}
            sceneLabel={baseLabel}
            recipe={recipe}
            scope={scope}
            repeats={validRepeats ? repeats : undefined}
            onRevisePrompt={onRevisePrompt}
            room={
              recipeHasPlaceholder(recipe.situations)
                ? 60
                : 60 - recipe.situations.length
            }
            onApply={(plan, index) => {
              const next = index === undefined
                ? appendSuggestedCuts(recipe, plan.cuts, useActor)
                : { ...recipe, situations: reviseCut(recipe.situations, index, plan.cuts[0]) };
              setApplied({
                revised: index !== undefined,
                before: recipe,
                after: next,
                beforeRepeats: repeatsText,
                afterRepeats: plan.repeats ? String(plan.repeats) : repeatsText,
              });
              if (index === undefined) setRecipe(next);
              else setCurrentRecipe(next);
              setError('');
              onReveal();
              if (plan.repeats) onRepeats(String(plan.repeats));
            }}
          />,
          document.querySelector('.connected-workspace') ?? document.body,
        )}
    </section>
  );
}
