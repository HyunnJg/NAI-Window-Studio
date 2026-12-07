import { useMemo, useState } from 'react';
import type { WildcardSweep } from '../../workspaceGeneration';
import { shotChoices } from '../../workspacePromptPieces';
import type { WorkspaceDraft } from '../preview/workspaceDraft';
import { randomWorkspaceSeed } from '../preview/workspaceDraft';

export default function WildcardShots({
  draft,
  disabled,
  canPrepare,
  onManage,
  onPrepare,
  onChange,
}: {
  draft: WorkspaceDraft;
  disabled: boolean;
  canPrepare: boolean;
  onManage: () => void;
  onPrepare: (sweep: WildcardSweep, count: number) => void;
  onChange: () => void;
}) {
  const [seed, setSeed] = useState(randomWorkspaceSeed);
  const [key, setKey] = useState('');
  const comparisonSeed = draft.seedMode === 'fixed' ? Number(draft.seed) : seed;
  const validSeed =
    draft.seedMode !== 'fixed' ||
    (/^\d+$/.test(draft.seed) && comparisonSeed <= 0xffffffff);
  const choices = useMemo(() => {
    try {
      return shotChoices(draft, comparisonSeed);
    } catch {
      return undefined;
    }
  }, [draft, comparisonSeed]);
  const selected = choices?.find((c) => c.key === key) ?? choices?.[0];
  return (
    <section
      className="connected-sidebar-panel wildcard-shots"
      aria-label="와일드카드 촬영"
    >
      <h3>와일드카드 촬영</h3>
      <fieldset disabled={disabled}>
        <button type="button" data-testid="open-wildcards" onClick={onManage}>
          와일드카드 관리
        </button>
        {!selected ? (
          <p>
            {choices
              ? '현재 씬에 후보가 있는 와일드카드를 넣으면 후보마다 한 장씩 예약할 수 있습니다.'
              : '현재 씬의 와일드카드 이름과 선택지 문법을 확인하세요.'}
          </p>
        ) : (
          <>
            {key && selected.key !== key && (
              <p role="status">이전에 고른 항목이 현재 씬에 없어 첫 항목을 표시합니다.</p>
            )}
            <label>
              후보마다 촬영할 항목
              <select
                value={selected.key}
                onChange={(e) => {
                  setKey(e.target.value);
                  onChange();
                }}
              >
                {choices?.map((c, i) => (
                  <option key={c.key} value={c.key}>
                    {i + 1}. {c.label} · 후보 {c.candidates.length}개 ·{' '}
                    {c.candidates[0].slice(0, 30) || '(빈 값)'}
                  </option>
                ))}
              </select>
            </label>
            <p>이 시드에서 찾은 위치 · {selected.fields.join(', ')}</p>
            <p>
              {validSeed
                ? `공통 시드 ${comparisonSeed}`
                : '현재 씬의 고정 시드를 확인하세요.'}
              {draft.seedMode === 'random' && (
                <button
                  type="button"
                  onClick={() => {
                    setSeed(randomWorkspaceSeed());
                    onChange();
                  }}
                >
                  새 시드
                </button>
              )}
            </p>
            <details>
              <summary>촬영 순서 · {selected.candidates.length}장</summary>
              <ol>
                {selected.candidates.slice(0, 60).map((v, i) => (
                  <li key={i}>{v.trim() || '(빈 값)'}</li>
                ))}
              </ol>
            </details>
            {selected.candidates.length > 60 && (
              <p>한 번에 60장까지 예약할 수 있습니다. 후보 수를 줄이세요.</p>
            )}
            <button
              type="button"
              data-testid="prepare-wildcard-shots"
              disabled={
                !canPrepare || !validSeed || selected.candidates.length > 60
              }
              onClick={() =>
                onPrepare(
                  { key: selected.key, seed: comparisonSeed },
                  selected.candidates.length,
                )
              }
            >
              후보별 {selected.candidates.length}장 예약 검토
            </button>
          </>
        )}
      </fieldset>
    </section>
  );
}
