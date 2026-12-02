/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import { useState } from 'react';
import {
  PromptPiece,
  multiPieceLines,
  validPieces,
} from '../../workspacePromptPieces';

export default function PromptPiecePanel({
  sceneLabel,
  pieces,
  disabled,
  onChange,
  onInsert,
}: {
  sceneLabel: string;
  pieces: PromptPiece[];
  disabled: boolean;
  onChange: (pieces: PromptPiece[]) => void;
  onInsert: (text: string) => void;
}) {
  const [error, setError] = useState('');
  const empty = { key: '', text: '', multi: false };
  const [editor, setEditor] = useState<PromptPiece>(empty);
  const [editing, setEditing] = useState('');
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
    setError('');
  };
  return (
    <section className="workspace-pieces" aria-label="현재 씬의 프롬프트 조각">
      <h3>현재 씬 · {sceneLabel}</h3>
      <p>
        프롬프트에 {'{맑음|비}'}처럼 선택지를 입력하거나 저장한 조각을 넣으세요.
        같은 시드는 같은 선택을 사용합니다.
      </p>
      {pieces.map((p) => (
        <button
          type="button"
          key={p.key}
          disabled={disabled}
          onClick={() => onInsert(`<${p.key}>`)}
        >
          {p.key} 삽입
        </button>
      ))}
      <fieldset disabled={disabled}>
        <legend>조각 편집</legend>
        <label>
          편집할 조각
          <select
            value={editing}
            onChange={(e) => {
              const piece = pieces.find((p) => p.key === e.target.value);
              setEditing(piece?.key ?? '');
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
            onChange={(e) => setEditor({ ...editor, multi: e.target.checked })}
          />
          줄마다 후보 한 개
        </label>
        {lines && lines.ignored > 0 && (
          <small>빈 줄 {lines.ignored}개 제외</small>
        )}
        <button
          data-testid="save-scene-piece"
          type="button"
          disabled={!editor.key.trim() || !editor.text.trim()}
          onClick={savePiece}
        >
          씬에 조각 적용
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
