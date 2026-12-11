import { useLayoutEffect, useRef, useState } from 'react';
import type { NameRule } from '../../resultNaming';
import { ResultNameRule } from './ResultNameRule';

type Range = 'picked' | 'filtered' | 'all' | 'scene';

interface Props {
  ranges: Record<Range, string[]>;
  filtered: boolean;
  onlyPicked: boolean;
  sceneLabel: string;
  rule: NameRule;
  setRule: (rule: NameRule) => void;
  names: Map<string, string> | undefined;
  busy: boolean;
  picksUnavailable: boolean;
  error: string;
  onSave: (ids: string[]) => void;
  onAssets: () => void;
  onClose: () => void;
}

export default function ResultZipDialog({
  ranges,
  filtered,
  onlyPicked,
  sceneLabel,
  rule,
  setRule,
  names,
  busy,
  picksUnavailable,
  error,
  onSave,
  onAssets,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [range, setRange] = useState<Range>(
    ranges.picked.length || onlyPicked ? 'picked' : filtered ? 'filtered' : 'all',
  );
  const options: Range[] = ['picked'];
  if (filtered && !onlyPicked) options.push('filtered');
  options.push('all', 'scene');
  const ids = ranges[range];
  const labels = {
    picked: filtered ? '필터 내 선별 컷' : '선별 컷',
    filtered: '현재 필터 결과 전체',
    all: '프로젝트 전체 결과',
    scene: '편집 중인 씬',
  };
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="result-zip-dialog"
      data-testid="result-zip"
      aria-labelledby="result-zip-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header>
        <h2 id="result-zip-title">ZIP 저장</h2>
        <button
          type="button"
          data-testid="zip-close"
          disabled={busy}
          onClick={onClose}
        >
          닫기
        </button>
      </header>
      <fieldset disabled={busy}>
        <legend>저장 범위</legend>
        {options.map((key) => (
          <label key={key}>
            <input
              type="radio"
              name="zip-range"
              data-testid={'zip-' + key}
              value={key}
              checked={range === key}
              disabled={!ranges[key].length}
              onChange={() => setRange(key)}
            />
            <span>
              {labels[key]}
              {key === 'picked' && picksUnavailable && (
                <small>선별 기록을 확인할 수 없습니다.</small>
              )}
              {key === 'scene' && sceneLabel && ' · ' + sceneLabel}
            </span>
            <strong>{ranges[key].length}장</strong>
          </label>
        ))}
      </fieldset>
      <ResultNameRule rule={rule} onChange={setRule} disabled={busy} />
      {names && ids.length > 0 && (
        <details>
          <summary>저장 파일명</summary>
          <ul>
            {ids.map((id) => (
              <li key={id}>{names.get(id)}</li>
            ))}
          </ul>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button
          type="button"
          data-testid="zip-assets"
          disabled={busy || !ranges.picked.length}
          onClick={onAssets}
        >
          게임 자산 ZIP · {labels.picked} {ranges.picked.length}장
        </button>
        <button
          type="button"
          data-testid="zip-save"
          disabled={busy || !ids.length}
          onClick={() => onSave(ids)}
        >
          {busy ? '저장 중…' : `${ids.length}장 ZIP 저장`}
        </button>
      </footer>
    </dialog>
  );
}
