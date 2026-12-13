import { tx } from '../../interfaceLanguage';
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
    picked: filtered ? tx('필터 내 선별 컷') : tx('선별 컷'),
    filtered: tx('현재 필터 결과 전체'),
    all: tx('프로젝트 전체 결과'),
    scene: tx('편집 중인 씬'),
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
        <h2 id="result-zip-title">{tx('ZIP 저장')}</h2>
        <button
          type="button"
          data-testid="zip-close"
          disabled={busy}
          onClick={onClose}
        >{tx('닫기')}</button>
      </header>
      <fieldset disabled={busy}>
        <legend>{tx('저장 범위')}</legend>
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
                <small>{tx('선별 기록을 확인할 수 없습니다.')}</small>
              )}
              {key === 'scene' && sceneLabel && ' · ' + sceneLabel}
            </span>
            <strong>{tx('{0}장', ranges[key].length)}</strong>
          </label>
        ))}
      </fieldset>
      <ResultNameRule rule={rule} onChange={setRule} disabled={busy} />
      {names && ids.length > 0 && (
        <details>
          <summary>{tx('저장 파일명')}</summary>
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
        >{tx('게임 자산 ZIP · {0} {1}장', labels.picked, ranges.picked.length)}</button>
        <button
          type="button"
          data-testid="zip-save"
          disabled={busy || !ids.length}
          onClick={() => onSave(ids)}
        >
          {busy ? tx('저장 중…') : tx('{0}장 ZIP 저장', ids.length)}
        </button>
      </footer>
    </dialog>
  );
}
