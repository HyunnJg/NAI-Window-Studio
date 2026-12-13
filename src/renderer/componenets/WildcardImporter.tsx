import { useMemo, useRef, useState } from 'react';
import { interfaceLanguage, tx } from '../../interfaceLanguage';
import type { PromptPiece } from '../../workspacePromptPieces';
import {
  planWildcardImport,
  readWildcardText,
  wildcardInputLimit,
  wildcardRequest,
} from '../../wildcardImport';

export default function WildcardImporter({
  pieces,
  sceneLabel,
  onSave,
  onCancel,
}: {
  pieces: PromptPiece[];
  sceneLabel: string;
  onSave: (next: PromptPiece[]) => void;
  onCancel: () => void;
}) {
  const [source, setSource] = useState('');
  const [preview, setPreview] = useState<ReturnType<typeof readWildcardText>>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [manualCopy, setManualCopy] = useState(false);
  const readId = useRef(0);
  const existing = useMemo(() => new Set(pieces.map((p) => p.key)), [pieces]);
  const chosen = useMemo(
    () => preview?.pieces.filter((p) => selected.has(p.key)) ?? [],
    [preview, selected],
  );
  const language = interfaceLanguage();
  const plan = useMemo<{
    pieces?: PromptPiece[];
    warning?: string;
    error?: string;
  }>(() => {
    try {
      return planWildcardImport(pieces, chosen);
    } catch (err) {
      return { error: (err as Error).message };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tx reads the current language indirectly.
  }, [pieces, chosen, language]);
  function inspect(text: string) {
    setPreview(undefined);
    setError('');
    try {
      const parsed = readWildcardText(text);
      setPreview(parsed);
      setSelected(
        new Set(
          parsed.pieces.filter((p) => !existing.has(p.key)).map((p) => p.key),
        ),
      );
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <fieldset className="wildcard-import">
      <legend>{tx('와일드카드 가져오기')}</legend>
      <button
        data-testid="wildcard-ai-request"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(wildcardRequest);
            setCopyStatus(
              tx('요청문을 복사했습니다. 외부 AI에서 주제를 바꿔 사용하세요.'),
            );
          } catch {
            setManualCopy(true);
            setCopyStatus(tx('아래 요청문을 선택해 복사하세요.'));
          }
        }}
      >{tx('AI 요청문 복사')}</button>
      {copyStatus && <small role="status">{copyStatus}</small>}
      {manualCopy && (
        <textarea
          aria-label={tx('AI 요청문')}
          readOnly
          value={wildcardRequest}
          onFocus={(e) => e.target.select()}
        />
      )}
      <label>{tx('JSON 파일 열기')}<input
          type="file"
          accept=".json,application/json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            const id = ++readId.current;
            setPreview(undefined);
            setSource('');
            setError('');
            if (file.size > wildcardInputLimit) {
              setError(tx('JSON 파일은 1 MiB까지 열 수 있습니다.'));
              return;
            }
            try {
              const text = await file.text();
              if (id === readId.current) {
                setSource(text);
                inspect(text);
              }
            } catch {
              if (id === readId.current)
                setError(tx('파일을 읽을 수 없습니다. 파일을 다시 선택하세요.'));
            }
          }}
        />
      </label>
      <label>{tx('JSON 붙여넣기')}<textarea
          rows={4}
          value={source}
          onChange={(e) => {
            readId.current += 1;
            setSource(e.target.value);
            setPreview(undefined);
            setError('');
          }}
        />
      </label>
      <button
        type="button"
        data-testid="wildcard-preview"
        disabled={!source.trim()}
        onClick={() => inspect(source)}
      >{tx('미리보기')}</button>
      {preview && (
        <>
          <strong>{tx('{0} · 기존 {1}개 · 가져오기 {2}개', sceneLabel, pieces.length, chosen.length)}</strong>
          {plan.warning && <small role="status">{plan.warning}</small>}
          {preview.ignored > 0 && <small>{tx('빈 줄 {0}개 제외', preview.ignored)}</small>}
          {preview.pieces.some((p) => existing.has(p.key)) && (
            <small>{tx('같은 이름은 선택해야 교체됩니다. 교체하면 같은 시드의 선택 결과도 달라질 수 있습니다.')}</small>
          )}
          <div className="wildcard-choices">
            {preview.pieces.map((p) => (
              <label key={p.key}>
                <input
                  type="checkbox"
                  checked={selected.has(p.key)}
                  onChange={(e) => {
                    const next = new Set(selected);
                    if (e.target.checked) next.add(p.key);
                    else next.delete(p.key);
                    setSelected(next);
                  }}
                />
                {p.key} ·{' '}
                {p.multi ? tx('후보 {0}개', p.text.split('\n').length) : tx('고정 문구')}
                {existing.has(p.key) ? tx(' · 기존 항목 교체') : ''}
                <small>{p.text.split('\n').slice(0, 2).join(' / ')}</small>
              </label>
            ))}
          </div>
          <button
            type="button"
            data-testid="wildcard-apply"
            disabled={!chosen.length || !plan.pieces}
            onClick={() => {
              if (chosen.length && plan.pieces) onSave(plan.pieces);
            }}
          >{tx('선택한 항목을 이 씬에 저장')}</button>
        </>
      )}
      {(error || (preview && plan.error)) && (
        <p role="alert">{error || plan.error}</p>
      )}
      <button type="button" onClick={onCancel}>{tx('가져오기 취소')}</button>
    </fieldset>
  );
}
