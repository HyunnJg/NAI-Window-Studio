/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import WildcardImporter from './WildcardImporter';
import { scenePieceUses } from '../../wildcardImport';
import type { WorkspaceDraft } from '../preview/workspaceDraft';
import { useState } from 'react';
import {
  PromptPiece,
  multiPieceLines,
  validPieces,
} from '../../workspacePromptPieces';

export default function PromptPiecePanel({
  sceneLabel,
  draft,
  recipeUses,
  pieces,
  disabled,
  onChange,
  onInsert,
}: {
  sceneLabel: string;
  draft: WorkspaceDraft;
  recipeUses: (token: string) => string[];
  pieces: PromptPiece[];
  disabled: boolean;
  onChange: (pieces: PromptPiece[]) => void;
  onInsert: (text: string) => void;
}) {
  const [error, setError] = useState('');
  const empty = { key: '', text: '', multi: false };
  const [editor, setEditor] = useState<PromptPiece>(empty);
  const [editing, setEditing] = useState('');
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState('');
  const uses = deleting ? scenePieceUses(editing, draft) : [];
  const recipes = deleting ? recipeUses(`<${editing}>`) : [];
  const lines = editor.multi ? multiPieceLines(editor.text) : undefined;
  const savePiece = () => {
    if (lines && !lines.candidates.length) return;
    const piece = lines
      ? { ...editor, text: lines.candidates.join('\n') }
      : editor;
    const next = editing
      ? pieces.map((p) => (p.key === editing ? piece : p))
      : [...pieces, piece];
    if (
      !validPieces(next) ||
      (editing && !pieces.some((p) => p.key === editing))
    ) {
      setError('모음.조각 형식의 고유한 이름과 조각 크기를 확인하세요.');
      return;
    }
    onChange(next);
    setEditor(piece);
    setEditing(piece.key);
    setDeleting(false);
    setNotice('조각을 이 씬에 저장했습니다.');
    setError('');
  };
  return (
    <section className="workspace-pieces" aria-label="현재 씬의 프롬프트 조각">
      <h3>현재 씬 · {sceneLabel}</h3>
      <p>
        프롬프트에 {'{맑음|비}'}처럼 선택지를 입력하거나 저장한 조각을 넣으세요.
        같은 시드는 같은 선택을 사용합니다.
      </p>
      {importing ? (
        <fieldset disabled={disabled}>
          <WildcardImporter
            pieces={pieces}
            sceneLabel={sceneLabel}
            onCancel={() => setImporting(false)}
            onSave={(next) => {
              onChange(next);
              setImporting(false);
              setEditing('');
              setEditor(empty);
              setNotice('선택한 와일드카드를 이 씬에 저장했습니다.');
            }}
          />
        </fieldset>
      ) : (
        <button
          type="button"
          data-testid="open-wildcard-import"
          disabled={disabled}
          onClick={() => {
            setError('');
            setNotice('');
            setDeleting(false);
            setImporting(true);
          }}
        >
          와일드카드 가져오기
        </button>
      )}
      {!importing &&
        pieces.map((p) => (
          <button
            type="button"
            key={p.key}
            data-piece-insert={p.key}
            disabled={disabled}
            onClick={() => onInsert(`<${p.key}>`)}
          >
            {p.key} · 프롬프트에 삽입
          </button>
        ))}
      {!importing && (
        <fieldset disabled={disabled}>
          <legend>조각 편집</legend>
          <label>
            편집할 조각
            <select
              value={editing}
              onChange={(e) => {
                const piece = pieces.find((p) => p.key === e.target.value);
                setEditing(piece?.key ?? '');
                setDeleting(false);
                setNotice('');
                setEditor(piece ?? empty);
                setError('');
              }}
            >
              <option value="">새 조각</option>
              {pieces.map((p) => (
                <option key={p.key}>{p.key}</option>
              ))}
            </select>
          </label>
          <label>
            모음.조각
            <input
              aria-label="조각 이름"
              maxLength={161}
              readOnly={!!editing}
              value={editor.key}
              onChange={(e) => setEditor({ ...editor, key: e.target.value })}
            />
          </label>
          <label>
            내용
            <textarea
              aria-label="조각 내용"
              rows={3}
              maxLength={65536}
              value={editor.text}
              onChange={(e) => setEditor({ ...editor, text: e.target.value })}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={editor.multi}
              onChange={(e) =>
                setEditor({ ...editor, multi: e.target.checked })
              }
            />
            줄마다 후보 한 개
          </label>
          <small>후보별로 한 장씩 촬영하려면 이 옵션을 켜고 후보를 한 줄씩 입력하세요.</small>
          {lines && lines.ignored > 0 && (
            <small>빈 줄 {lines.ignored}개 제외</small>
          )}
          <button
            data-testid="save-scene-piece"
            type="button"
            disabled={!editor.key.trim() || !editor.text.trim()}
            onClick={savePiece}
          >
            이 씬에 저장
          </button>
          {editing && (
            <button type="button" onClick={() => setDeleting(true)}>
              조각 삭제
            </button>
          )}
          {deleting && (
            <div aria-label="조각 삭제 확인">
              <p>{editing} 조각을 이 씬에서 삭제할까요?</p>
              {uses.length > 0 && (
                <p>먼저 다음 위치에서 참조를 지우세요. {uses.join(', ')}</p>
              )}
              {recipes.length > 0 && (
                <p>
                  이 씬으로 다음 조합을 촬영하려면 조각 참조를 바꿔야 합니다.{' '}
                  {recipes.join(', ')}
                </p>
              )}
              <button type="button" onClick={() => setDeleting(false)}>
                돌아가기
              </button>
              <button
                type="button"
                disabled={uses.length > 0}
                onClick={() => {
                  onChange(pieces.filter((p) => p.key !== editing));
                  setEditor(empty);
                  setEditing('');
                  setDeleting(false);
                  setError('');
                  setNotice('조각을 삭제했습니다.');
                }}
              >
                삭제 확인
              </button>
            </div>
          )}
        </fieldset>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
