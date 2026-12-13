import { tx } from '../../interfaceLanguage';
import { useEffect, useRef, useState } from 'react';
import {
  gameAssetFilename,
  missingGameAssetEmotions,
  suggestedExpressionId,
  validateGameAssetRows,
} from '../../gameAssetExport';
import type { GameAssetRow } from '../../gameAssetExport';
import { restoreGameAssetRows } from '../generation/gameAssetSession';
import type { GameAssetSession } from '../generation/gameAssetSession';
import type { PromptPreset } from '../../promptLibrary';
import type { SceneRecipe } from '../generation/sceneRecipe';
import type { RecipeSource } from './RecipeSourceSummary';
import MissingExpressionDraft from './MissingExpressionDraft';
import { emotionCuts } from '../../workspaceEmotionCuts';
import { resultLabel, type ProjectImage } from '../../workspaceProject';
import type { GenerationClient } from '../../workspaceGeneration';

type ReadPreview = (
  id: string,
  signal: AbortSignal,
) => ReturnType<GenerationClient['image']>;

function AssetPreview({
  id,
  number,
  existingURL,
  read,
}: {
  id: string;
  number: number;
  existingURL: string;
  read: ReadPreview;
}) {
  const [url, setURL] = useState(existingURL);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (existingURL) return undefined;
    const controller = new AbortController();
    let objectURL = '';
    async function load() {
      try {
        const reply = await read(id, controller.signal);
        if (controller.signal.aborted) return;
        if (!reply.ok) {
          setFailed(true);
          return;
        }
        objectURL = URL.createObjectURL(
          new Blob([Uint8Array.from(reply.value)], { type: 'image/png' }),
        );
        setURL(objectURL);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    load();
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [id, existingURL, read]);
  if (failed) return <small role="status">{tx('미리보기를 열 수 없습니다.')}</small>;
  if (!url) return <small role="status">{tx('컷을 불러오는 중…')}</small>;
  return (
    <img
      className="game-asset-row-preview"
      data-testid="game-asset-preview-image"
      data-asset-id={id}
      src={url}
      alt={tx('결과 {0} 원본', number)}
      onError={() => setFailed(true)}
    />
  );
}

interface Props {
  session: GameAssetSession;
  recipeBase?: RecipeSource;
  presets: PromptPreset[];
  onDraft?: (draft: SceneRecipe) => void;
  images: ProjectImage[];
  scenes: { id: string; name: string }[];
  numbers: number[];
  selected: string;
  selectedURL: string;
  readPreview: ReadPreview;
  busy: boolean;
  stale: boolean;
  error: string;
  onSave: (rows: GameAssetRow[], expected: string[]) => void;
  onClose: () => void;
}

function firstCharacterCaseMismatch(rows: GameAssetRow[]) {
  const spellings = new Map<string, string>();
  for (const row of rows) {
    const id = row.characterId.normalize('NFC');
    const key = id.toLowerCase();
    const previous = spellings.get(key);
    if (previous !== undefined && previous !== id) return [previous, id];
    spellings.set(key, id);
  }
  return undefined;
}

export default function GameAssetExportEditor({
  session,
  recipeBase,
  presets,
  onDraft,
  images,
  scenes,
  numbers,
  selected,
  selectedURL,
  readPreview,
  busy,
  stale,
  error,
  onSave,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [drafts, setDrafts] = useState(() =>
    restoreGameAssetRows(session, images, scenes),
  );
  const [language, setLanguage] = useState(session.language);
  const [expected, setExpected] = useState(session.expected);
  const [expressionEdits, setExpressionEdits] = useState<
    Record<string, string>
  >(() => {
    const edits: Record<string, string> = {};
    for (const { id } of images) {
      const edit = session.cuts.get(id)?.expressionEdit;
      if (edit !== undefined) edits[id] = edit;
    }
    return edits;
  });
  useEffect(() => {
    for (const draft of drafts) {
      session.cuts.set(draft.imageId, {
        draft: { ...draft },
        expressionEdit: expressionEdits[draft.imageId],
      });
    }
    session.language = language;
    session.expected = expected;
  }, [session, drafts, expressionEdits, language, expected]);
  const rows = drafts.map((row) => ({
    ...row,
    expressionId:
      expressionEdits[row.imageId] ??
      suggestedExpressionId(row.expressionId, language),
  }));
  const [character, setCharacter] = useState('');
  const [previewId, setPreviewId] = useState('');
  const validation = validateGameAssetRows(
    rows,
    images.map((image) => image.id),
  );
  const problem = stale
    ? tx('선별 목록이나 씬 범위가 바뀌었습니다. 닫고 내보낼 컷을 다시 확인해 주세요.')
    : validation;
  const caseMismatch = !problem && firstCharacterCaseMismatch(rows);
  const coverage =
    expected.length && !problem ? missingGameAssetEmotions(rows, expected) : [];

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => {
      modal?.close();
    };
  }, []);

  const edit = (index: number, values: Partial<GameAssetRow>) => {
    setDrafts((current) =>
      current.map((row, i) => (i === index ? { ...row, ...values } : row)),
    );
  };

  return (
    <dialog
      ref={dialog}
      className="game-asset-editor"
      data-testid="game-asset-editor"
      aria-labelledby="game-asset-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header>
        <h2 id="game-asset-title">{tx('게임 자산 ZIP')}</h2>
        <button
          type="button"
          data-testid="game-asset-close"
          disabled={busy}
          onClick={onClose}
        >{tx('닫기')}</button>
      </header>
      <p>{tx('선별한 PNG {0}장, 자산 목록(JSON·CSV), 인물별 표정 수량표를 함께 저장합니다.', images.length)}</p>
      <fieldset disabled={busy || stale}>
        {drafts.some((row) => row.expressionId) && (
          <label className="game-asset-bulk">{tx('추천 표정 ID')}<select
              data-testid="game-asset-expression-language"
              value={language}
              onChange={(e) =>
                setLanguage(e.target.value === 'en' ? 'en' : 'ko')
              }
            >
              <option value="ko">{tx('한글 (기쁨)')}</option>
              <option value="en">{tx('영문 (happy)')}</option>
            </select>
          </label>
        )}
        {rows.length > 1 && (
          <div className="game-asset-bulk">
            <label htmlFor="game-asset-character">{tx('공통 인물 ID')}{' '}
              <input
                id="game-asset-character"
                data-testid="game-asset-bulk-character"
                value={character}
                onChange={(e) => setCharacter(e.target.value)}
              />
            </label>
            <button
              type="button"
              data-testid="game-asset-fill-character"
              disabled={
                !character.trim() || rows.every((row) => row.characterId.trim())
              }
              onClick={() =>
                setDrafts((current) =>
                  current.map((row) =>
                    row.characterId.trim()
                      ? row
                      : { ...row, characterId: character.trim() },
                  ),
                )
              }
            >{tx('빈 인물 ID 채우기')}</button>
          </div>
        )}
        {caseMismatch && (
          <p role="status">{tx('인물 ID ‘{0}’와 ‘{1}’는 대소문자가 달라 각각 집계됩니다. 같은 인물이면 표기를 맞춰 주세요.', caseMismatch[0], caseMismatch[1])}</p>
        )}
        <details className="game-asset-coverage">
          <summary>{tx('목표 표정 점검')}{expected.length > 0 && tx(' ({0}개)', expected.length)}
          </summary>
          <p>{tx('이번 ZIP에 한 장 이상 담긴 인물마다 필요한 표정을 고르세요. 슬픔은 ‘슬픔’ 또는 ‘sad’로 집계합니다. ‘custom_sad’처럼 직접 지은 ID는 해당 감정으로 집계하지 않습니다.')}</p>
          <div className="game-asset-bulk">
            {emotionCuts.map(({ name }) => (
              <label key={name}>
                <input
                  type="checkbox"
                  checked={expected.includes(name)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setExpected((current) =>
                      checked
                        ? [...current, name]
                        : current.filter((item) => item !== name),
                    );
                  }}
                />{' '}
                {tx(name)}
              </label>
            ))}
          </div>
          {!!expected.length && !problem && (
            <ul aria-label={tx('인물별 빠진 목표 표정')}>
              {coverage.map(
                ({ character, missing }) => (
                  <li key={character}>
                    {character} ·{' '}
                    {missing.length
                      ? tx('누락: {0}', missing.map((name) => tx(name)).join(', '))
                      : tx('모두 포함')}
                  </li>
                ),
              )}
            </ul>
          )}
          {onDraft && recipeBase && (
            <MissingExpressionDraft
              base={recipeBase}
              coverage={coverage}
              presets={presets}
              onDraft={onDraft}
            />
          )}
        </details>
        <div className="game-asset-table">
          <table aria-label={tx('게임 자산 파일명 편집')}>
            <thead>
              <tr>
                <th scope="col">{tx('선별 컷')}</th>
                <th scope="col">{tx('인물 ID')}</th>
                <th scope="col">{tx('표정 ID')}</th>
                <th scope="col">{tx('번호')}</th>
                <th scope="col">{tx('PNG 파일명')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const image = images[i];
                const currentURL = selected === row.imageId ? selectedURL : '';
                const previewOpen = !stale && previewId === row.imageId;
                const name =
                  scenes.find((scene) => scene.id === image.sceneId)?.name ??
                  (image.origin === 'v3-pick' ? image.sourceScene : image.sceneId);
                return (
                  <tr key={row.imageId} data-asset-id={row.imageId}>
                    <th scope="row">
                      {name}
                      <small>{tx('결과 {0} ·', numbers[i])}{' '}
                        {image.origin === 'v3-pick' ? image.filename : resultLabel(image)}
                      </small>
                      <button
                        type="button"
                        data-testid={`game-asset-preview-${i + 1}`}
                        aria-expanded={previewOpen}
                        aria-label={tx('결과 {0} 미리보기', numbers[i])}
                        onClick={() =>
                          setPreviewId(previewOpen ? '' : row.imageId)
                        }
                      >
                        {previewOpen ? tx('미리보기 접기') : tx('미리보기')}
                      </button>
                      {previewOpen && (
                        <AssetPreview
                          key={currentURL}
                          id={row.imageId}
                          number={numbers[i]}
                          existingURL={currentURL}
                          read={readPreview}
                        />
                      )}
                    </th>
                    <td>
                      <input
                        aria-label={tx('결과 {0} 인물 ID', numbers[i])}
                        data-testid={`game-asset-character-${i + 1}`}
                        value={row.characterId}
                        onChange={(e) =>
                          edit(i, { characterId: e.target.value })
                        }
                      />
                    </td>
                    <td>
                      <input
                        aria-label={tx('결과 {0} 표정 ID', numbers[i])}
                        data-testid={`game-asset-expression-${i + 1}`}
                        value={row.expressionId}
                        onChange={(e) => {
                          const value = e.target.value;
                          setExpressionEdits((current) => ({
                            ...current,
                            [row.imageId]: value,
                          }));
                        }}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={tx('결과 {0} 번호', numbers[i])}
                        data-testid={`game-asset-variant-${i + 1}`}
                        type="number"
                        min={1}
                        max={999}
                        step={1}
                        value={row.variant || ''}
                        onChange={(e) =>
                          edit(i, { variant: Number(e.target.value) })
                        }
                      />
                    </td>
                    <td data-testid={`game-asset-filename-${i + 1}`}>
                      {row.characterId && row.expressionId && row.variant > 0
                        ? gameAssetFilename(row)
                        : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </fieldset>
      <footer>
        {(problem || error) && <p role="alert">{problem || error}</p>}
        <button
          type="button"
          data-testid="game-asset-save"
          disabled={busy || !!problem}
          onClick={() => {
            if (!busy && !problem) onSave(rows, expected);
          }}
        >
          {busy ? tx('저장 중…') : tx('ZIP 저장')}
        </button>
      </footer>
    </dialog>
  );
}
