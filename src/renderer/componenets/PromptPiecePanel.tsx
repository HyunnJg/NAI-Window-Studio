import { tx } from '../../interfaceLanguage';
/* eslint jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import WildcardImporter from './WildcardImporter';
import EmotionPicker from './EmotionPicker';
import { scenePieceUses } from '../../wildcardImport';
import { characterLimit } from '../../workspaceCatalog';
import type { WorkspaceDraft } from '../preview/workspaceDraft';
import { useState } from 'react';
import {
  PromptPiece,
  multiPieceLines,
  validPieces,
} from '../../workspacePromptPieces';

function appendPiece(input: string, token: string) {
  const head = input.trimEnd();
  if (!head) return token;
  // A new paragraph may be intentional, especially in a character prompt.
  if (input.slice(head.length).includes('\n')) return input + token;
  return head + (head.endsWith(',') ? ' ' : ', ') + token;
}

function shortCardName(label: string) {
  const chars = Array.from(label.slice(0, 66));
  return chars.length > 32 ? chars.slice(0, 31).join('') + '…' : label;
}

export default function PromptPiecePanel({
  sceneLabel,
  draft,
  characterLabels = {},
  recipeUses,
  pieces,
  disabled,
  onChange,
  onInsert,
}: {
  sceneLabel: string;
  draft: WorkspaceDraft;
  characterLabels?: Record<string, string>;
  recipeUses: (token: string) => string[];
  pieces: PromptPiece[];
  disabled: boolean;
  onChange: (pieces: PromptPiece[]) => void;
  onInsert: (patch: Partial<WorkspaceDraft>) => void;
}) {
  const [error, setError] = useState('');
  const empty = { key: '', text: '', multi: false };
  const [editor, setEditor] = useState<PromptPiece>(empty);
  const [editing, setEditing] = useState('');
  const [emotions, setEmotions] = useState<string[]>([]);
  const original = editing ? pieces.find((p) => p.key === editing) : empty;
  const changed =
    !original ||
    original.key !== editor.key ||
    original.text !== editor.text ||
    original.multi !== editor.multi;
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState('');
  const [targetId, setTargetId] = useState('');
  const [field, setField] = useState<'prompt' | 'negativePrompt'>('prompt');
  const supportsCards = characterLimit(draft) > 0;
  const index = draft.characters.findIndex((c) => c.id === targetId);
  const card = draft.characters[index];
  const current = targetId ? card?.[field] : draft[field];
  const scope = targetId ? (card ? tx('캐릭터 {0}', index + 1) : tx('삭제된 캐릭터')) : tx('씬 전체');
  const destination = scope + (field === 'prompt' ? tx(' 프롬프트') : ' UC');
  let blocked = '';
  if (targetId) {
    if (!card) blocked = tx('선택한 캐릭터가 없습니다. 삽입 대상을 다시 선택하세요.');
    else if (!supportsCards) blocked = tx('현재 모델에서는 캐릭터 입력을 사용할 수 없습니다.');
    else if (!card.enabled) blocked = tx('{0} 카드가 꺼져 있습니다. 다른 대상을 선택하세요.', scope);
  }
  let hint = blocked;
  if (!blocked && field === 'negativePrompt') {
    if (draft.model === 'nai-diffusion-5-full-medium')
      hint = tx('이 모델에서 UC는 저장만 합니다. 후보별 촬영에는 프롬프트를 사용하세요.');
    else if (card && !card.prompt.trim())
      hint = tx('이 카드의 프롬프트를 입력해야 UC가 촬영에 사용됩니다.');
  }
  const insert = (key: string) => {
    if (disabled || blocked || current === undefined) return;
    const next = appendPiece(current, `<${key}>`);
    if (targetId) {
      onInsert({
        characters: draft.characters.map((c) =>
          c.id === targetId ? { ...c, [field]: next } : c,
        ),
      });
    } else {
      onInsert({ [field]: next });
    }
    setNotice('');
  };
  const uses = deleting ? scenePieceUses(editing, draft) : [];
  const recipes = deleting ? recipeUses(`<${editing}>`) : [];
  const lines = editor.multi ? multiPieceLines(editor.text) : undefined;
  const openPiece = (piece: PromptPiece = empty) => {
    setEditing(piece.key);
    setEditor(piece);
    setDeleting(false);
    setNotice('');
    setError('');
  };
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
      setError(tx('모음.조각 형식의 고유한 이름과 조각 크기를 확인하세요.'));
      return;
    }
    onChange(next);
    setEditor(piece);
    setEditing(piece.key);
    setDeleting(false);
    setNotice(tx('조각을 이 씬에 저장했습니다.'));
    setError('');
  };
  return (
    <section className="workspace-pieces" aria-label={tx('현재 씬의 프롬프트 조각')}>
      <div className="piece-heading">
        <div>
          <h3>{tx('현재 씬 · {0}', sceneLabel)}</h3>
          <p>{tx('입력란에 {맑음|비}처럼 선택지를 쓰거나 저장한 조각을 넣으세요. 같은 시드는 같은 선택을 사용합니다.')}</p>
        </div>
        {!importing && (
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
          >{tx('와일드카드 가져오기')}</button>
        )}
      </div>
      {importing && (
        <fieldset className="piece-import" disabled={disabled}>
          <WildcardImporter
            pieces={pieces}
            sceneLabel={sceneLabel}
            onCancel={() => setImporting(false)}
            onSave={(next) => {
              onChange(next);
              setImporting(false);
              setEditing('');
              setEditor(empty);
              setNotice(tx('선택한 와일드카드를 이 씬에 저장했습니다.'));
            }}
          />
        </fieldset>
      )}
      {!importing && (
        <fieldset className="piece-insertion" disabled={disabled}>
          <legend>{tx('와일드카드 삽입')}</legend>
          <div className="piece-controls">
            <label>{tx('삽입 대상')}<select
                data-testid="piece-target"
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
              >
                <option value="">{tx('씬 전체')}</option>
                {targetId && !card && <option disabled value={targetId}>{tx('삭제된 캐릭터')}</option>}
                {draft.characters.map((c, i) => {
                  const name = shortCardName(characterLabels[c.id] || c.prompt.trim() || tx('작성 대기'));
                  const reason = !supportsCards ? tx('모델 미지원') : !c.enabled ? tx('꺼짐') : '';
                  return (
                    <option key={c.id} value={c.id} disabled={!!reason}>
                      {[tx('캐릭터 {0}', i + 1), name, reason].filter(Boolean).join(' · ')}
                    </option>
                  );
                })}
              </select>
            </label>
            <div className="connected-prompt-tabs" role="group" aria-label={tx('삽입할 입력란')}>
              {(['prompt', 'negativePrompt'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  data-testid={key === 'prompt' ? 'piece-prompt' : 'piece-uc'}
                  aria-pressed={field === key}
                  onClick={() => setField(key)}
                >
                  {key === 'prompt' ? tx('프롬프트') : tx('UC (부정)')}
                </button>
              ))}
            </div>
          </div>
          {hint && <p role="status" data-testid="piece-target-hint">{hint}</p>}
          {!blocked && (
            <p className="piece-current" role="status">
              <strong>{tx('{0} 끝부분', destination)}</strong>
              {current?.trim() ? (current.length > 100 ? '…' + current.slice(-100) : current) : tx('비어 있음')}
            </p>
          )}
          <div className="piece-buttons">
            {!pieces.length && <p>{tx('조각을 저장하거나 가져오면 여기에 표시됩니다.')}</p>}
            {pieces.map((p) => (
              <button
                type="button"
                key={p.key}
                data-piece-insert={p.key}
                disabled={disabled || !!blocked}
                onClick={() => insert(p.key)}
              >{tx('{0} · {1}에 삽입', p.key, destination)}</button>
            ))}
          </div>
        </fieldset>
      )}
      {!importing && (
        <fieldset disabled={disabled}>
          <legend>{tx('조각 편집')}</legend>
          <EmotionPicker
            testId="piece-emotions"
            label={tx('새 와일드카드로 복사 · 한 줄에 한 후보')}
            selected={emotions}
            onSelect={setEmotions}
            action={tx('복사')}
            blockedReason={
              changed
                ? tx('편집 중인 조각을 먼저 저장하거나 변경을 되돌려 주세요.')
                : undefined
            }
            onAdd={(cuts) => {
              const base = '기본.감정';
              const names = new Set(pieces.map((piece) => piece.key));
              let key = base;
              for (let n = 2; names.has(key); n += 1) {
                key = `${base}${n}`;
              }
              setEditing('');
              setDeleting(false);
              setEditor({
                key,
                multi: true,
                text: cuts.map((cut) => cut.emotion).join('\n'),
              });
              setEmotions([]);
              setNotice(
                tx('감정을 복사했습니다. 내용을 확인한 뒤 이 씬에 저장하세요.'),
              );
              setError('');
            }}
          />
          <label>{tx('편집할 조각')}<select
              data-testid="piece-editor-key"
              value={editing}
              onChange={(e) =>
                openPiece(pieces.find((p) => p.key === e.target.value))
              }
            >
              <option value="">{tx('새 조각')}</option>
              {pieces.map((p) => (
                <option key={p.key}>{p.key}</option>
              ))}
            </select>
          </label>
          <label>{tx('모음.조각')}<input
              aria-label={tx('조각 이름')}
              maxLength={161}
              readOnly={!!editing}
              value={editor.key}
              onChange={(e) => setEditor({ ...editor, key: e.target.value })}
            />
          </label>
          <label>{tx('내용')}<textarea
              aria-label={tx('조각 내용')}
              rows={3}
              maxLength={65536}
              value={editor.text}
              onChange={(e) => setEditor({ ...editor, text: e.target.value })}
            />
          </label>
          <label>
            <input
              type="checkbox"
              data-testid="piece-multi"
              checked={editor.multi}
              onChange={(e) =>
                setEditor({ ...editor, multi: e.target.checked })
              }
            />{tx('줄마다 후보 한 개')}</label>
          <small>{tx('후보별로 한 장씩 촬영하려면 이 옵션을 켜고 후보를 한 줄씩 입력하세요.')}</small>
          {lines && lines.ignored > 0 && (
            <small>{tx('빈 줄 {0}개 제외', lines.ignored)}</small>
          )}
          <div className="piece-edit-actions">
            <button
              data-testid="save-scene-piece"
              type="button"
              disabled={!editor.key.trim() || !editor.text.trim()}
              onClick={savePiece}
            >{tx('이 씬에 저장')}</button>
            {changed && (
              <button
                data-testid="piece-reset"
                type="button"
                onClick={() => openPiece(original)}
              >{tx('편집 되돌리기')}</button>
            )}
          </div>
          {editing && (
            <button type="button" onClick={() => setDeleting(true)}>{tx('조각 삭제')}</button>
          )}
          {deleting && (
            <div aria-label={tx('조각 삭제 확인')}>
              <p>{tx('{0} 조각을 이 씬에서 삭제할까요?', editing)}</p>
              {uses.length > 0 && (
                <p>{tx('먼저 다음 위치에서 참조를 지우세요. {0}', uses.join(', '))}</p>
              )}
              {recipes.length > 0 && (
                <p>{tx('이 씬으로 다음 조합을 촬영하려면 조각 참조를 바꿔야 합니다.')}{' '}
                  {recipes.join(', ')}
                </p>
              )}
              <button type="button" onClick={() => setDeleting(false)}>{tx('돌아가기')}</button>
              <button
                type="button"
                disabled={uses.length > 0}
                onClick={() => {
                  onChange(pieces.filter((p) => p.key !== editing));
                  setEditor(empty);
                  setEditing('');
                  setDeleting(false);
                  setError('');
                  setNotice(tx('조각을 삭제했습니다.'));
                }}
              >{tx('삭제 확인')}</button>
            </div>
          )}
        </fieldset>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
