import { tx } from '../../interfaceLanguage';
import { useState } from 'react';
import type { PromptPreset } from '../../promptLibrary';
import { scenePieceUses } from '../../wildcardImport';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import {
  addCardCuts,
  availableCutSlots,
  extraCuts,
  reviewCardCuts,
} from '../generation/recipeCutBatch';
import type { CardCut } from '../generation/recipeCutBatch';
import type { SceneRecipe } from '../generation/sceneRecipe';
import type { OpenShotPreview } from '../generation/shotPreview';

const pageSize = 60;

interface Props {
  onPreview: OpenShotPreview;
  emotions: CardCut[];
  recipe: SceneRecipe;
  useActor: boolean;
  base: WorkspaceScene;
  presets: PromptPreset[];
  sources: WorkspaceScene[];
  canPrepare: boolean;
  onCommit: (next: SceneRecipe, scenes?: WorkspaceScene[]) => void;
}

export default function RecipeCutActions({
  emotions,
  recipe,
  useActor,
  base,
  presets,
  sources,
  canPrepare,
  onPreview,
  onCommit,
}: Props) {
  const [source, setSource] = useState('');
  const [text, setText] = useState('');
  const [omitted, setOmitted] = useState(new Set<number>());
  const [start, setStart] = useState(0);
  const [actionError, setActionError] = useState('');
  const resetSelection = () => {
    setStart(0);
    setOmitted(new Set());
    setActionError('');
  };
  const pieces = (base.draft.pieces ?? []).filter((piece) => piece.multi);
  const piece = pieces.find((p) => p.key === source);
  const pasted = source === 'paste';
  let choices: CardCut[] = [];
  let problem = '';
  try {
    choices = extraCuts(pasted ? text : (piece?.text ?? ''), pasted);
  } catch (error) {
    problem = (error as Error).message;
  }
  const selected = choices.filter((_, index) => !omitted.has(index));
  const cuts = [...emotions, ...selected];
  const ready = source ? selected.length > 0 : emotions.length > 0;
  const slots = availableCutSlots(recipe);
  let review: ReturnType<typeof reviewCardCuts> | undefined;
  if (source && ready) {
    try {
      review = reviewCardCuts(recipe, cuts, useActor, base, presets, sources);
      if (review.added > review.remaining) {
        problem = tx('새 씬 {0}개가 필요합니다. 남은 자리는 {1}개입니다.', review.added, review.remaining);
      }
    } catch (error) {
      problem = (error as Error).message;
    }
  }
  const commit = (direct: boolean) => {
    if (!ready || (direct && (!review || problem || !canPrepare))) return;
    try {
      onCommit(
        review?.next ?? addCardCuts(recipe, cuts, useActor),
        direct ? review?.scenes : undefined,
      );
      setSource('');
      setText('');
      resetSelection();
    } catch (error) {
      setActionError((error as Error).message);
    }
  };
  return (
    <div className="recipe-cut-batch">
      <label htmlFor="extra-cut-source">{tx('추가 연출')}<select
          id="extra-cut-source"
          data-testid="extra-cut-source"
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            resetSelection();
          }}
        >
          <option value="">{tx('없음')}</option>
          <option value="paste">{tx('한 줄씩 붙여넣기')}</option>
          {pieces.map((p) => (
            <option key={p.key} value={p.key}>{tx('와일드카드 · {0}', p.key)}</option>
          ))}
        </select>
      </label>
      {pasted && (
        <label htmlFor="extra-cut-text">{tx('한 줄에 태그 한 묶음 · 이름도 넣으려면 이름과 태그 사이를 탭으로 구분하세요.')}<textarea
            id="extra-cut-text"
            data-testid="extra-cut-text"
            rows={3}
            maxLength={65536}
            placeholder={tx('손인사\twaving, smile\nreading a book')}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              resetSelection();
            }}
          />
        </label>
      )}
      {piece && scenePieceUses(piece.key, base.draft).length > 0 && (
        <small>{tx('이 조각을 참조하는 기존 입력은 그대로 전개됩니다. 연출이 겹치면 원래 입력에서 조각을 빼세요.')}</small>
      )}
      {choices.length > 0 && (
        <>
          <label htmlFor="extra-cut-all">
            <input
              type="checkbox"
              id="extra-cut-all"
              data-testid="extra-cuts-all"
              checked={!omitted.size}
              onChange={(e) =>
                setOmitted(new Set(e.target.checked ? [] : choices.keys()))
              }
            />{tx('추가 연출 전체 선택 · {0} / {1}', selected.length, choices.length)}</label>
          {choices.length > pageSize && (
            <div className="cut-batch-pages">
              <button
                type="button"
                disabled={start === 0}
                onClick={() => setStart(start - pageSize)}
              >{tx('이전')}</button>
              <span>
                {start + 1}–{Math.min(start + pageSize, choices.length)} /{' '}
                {choices.length}
              </span>
              <button
                type="button"
                data-testid="extra-cuts-next"
                disabled={start + pageSize >= choices.length}
                onClick={() => setStart(start + pageSize)}
              >{tx('다음')}</button>
            </div>
          )}
          <div className="emotion-options" key={start}>
            {choices.slice(start, start + pageSize).map((cut, offset) => {
              const index = start + offset;
              const id = `extra-cut-${index}`;
              return (
                <label key={id} htmlFor={id}>
                  <input
                    type="checkbox"
                    id={id}
                    data-testid={id}
                    checked={!omitted.has(index)}
                    onChange={(e) => {
                      const next = new Set(omitted);
                      if (e.target.checked) next.delete(index);
                      else next.add(index);
                      setOmitted(next);
                    }}
                  />
                  <span>
                    {cut.name} <small>{cut.emotion}</small>
                  </span>
                </label>
              );
            })}
          </div>
        </>
      )}
      {source && (
        <div className="cut-batch-summary" role="status">
          <strong>{tx('기본 감정 {0}개 + 추가 연출 {1}개', emotions.length, selected.length)}</strong>
          {!selected.length && !problem && (
            <small>{tx('연출을 한 줄 이상 입력하거나 후보를 선택하세요. 감정만 추가하려면 추가 연출에서 ‘없음’을 고르세요.')}</small>
          )}
          {review && (
            <>
              <span>{tx('현재 조합 포함 · {0}장 / 최대 60장 · 컷당 1장', review.scenes.length)}</span>
              <span data-testid="cut-batch-cost">{tx('참조 추가분 {0} Anlas', review.cost)}</span>
              <small>{tx('검토 시 새 씬 {0}개 저장 ·', review.added)}{' '}{tx('{0}개 재사용. 실행을 취소해도 씬은 남습니다.', review.scenes.length - review.added)}</small>
            </>
          )}
          {!canPrepare && (
            <small>{tx('온라인 모드와 요청 간격을 확인하세요. 조합에 추가만 할 수도 있습니다.')}</small>
          )}
          {problem && <span role="alert">{problem}</span>}
        </div>
      )}
      {!source && cuts.length > slots && (
        <small>{tx('이 조합에는 감정을 {0}개까지 더 넣을 수 있습니다.', slots)}</small>
      )}
      <div className="cut-batch-actions">
        <button
          type="button"
          data-testid="add-recipe-batch"
          disabled={!ready || cuts.length > slots}
          onClick={() => commit(false)}
        >
          {source
            ? tx('조합에 {0}컷 추가', cuts.length)
            : tx('선택한 감정 {0}개 추가', emotions.length)}
        </button>
        {source && review && (
          <button type="button" data-testid="preview-cut-batch"
            onClick={() => onPreview({ recipe: review.scenes }, 1, () => commit(true))}
          >{tx('촬영 미리보기')}</button>
        )}
        {source && (
          <button
            type="button"
            data-testid="review-cut-batch"
            disabled={!review || !!problem || !canPrepare}
            onClick={() => commit(true)}
          >
            {review ? tx('{0}장 예약 검토', review.scenes.length) : tx('예약 검토')}</button>
        )}
      </div>
      {actionError && <span role="alert">{actionError}</span>}
    </div>
  );
}
