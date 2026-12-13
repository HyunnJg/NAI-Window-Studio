import { tx } from '../../interfaceLanguage';
import { useMemo, useState } from 'react';
import type { WildcardSweep } from '../../workspaceGeneration';
import { shotChoices } from '../../workspacePromptPieces';
import type { WorkspaceDraft } from '../preview/workspaceDraft';
import { randomWorkspaceSeed } from '../preview/workspaceDraft';

// Translate built-in field labels only. A named wildcard is user data.
function fieldLabel(field: string) {
  if (field === '기본 프롬프트' || field === '부정 프롬프트') return tx(field);
  const match = /^캐릭터 (\d+) (기본|부정)$/.exec(field);
  if (!match) return field;
  return tx(match[2] === '기본' ? '캐릭터 {0} 기본' : '캐릭터 {0} 부정', match[1]);
}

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
      aria-label={tx('와일드카드 촬영')}
    >
      <h3>{tx('와일드카드 촬영')}</h3>
      <fieldset disabled={disabled}>
        <button type="button" data-testid="open-wildcards" onClick={onManage}>{tx('와일드카드 관리')}</button>
        {!selected ? (
          <p>
            {choices
              ? tx('현재 씬에 후보가 있는 와일드카드를 넣으면 후보마다 한 장씩 예약할 수 있습니다.')
              : tx('현재 씬의 와일드카드 이름과 선택지 문법을 확인하세요.')}
          </p>
        ) : (
          <>
            {key && selected.key !== key && (
              <p role="status">{tx('이전에 고른 항목이 현재 씬에 없어 첫 항목을 표시합니다.')}</p>
            )}
            <label>{tx('후보마다 촬영할 항목')}<select
                value={selected.key}
                onChange={(e) => {
                  setKey(e.target.value);
                  onChange();
                }}
              >
                {choices?.map((c, i) => (
                  <option key={c.key} value={c.key}>{tx('{0}. {1} · 후보 {2}개 ·', i + 1, c.key === c.label ? c.label : fieldLabel(c.label), c.candidates.length)}{' '}
                    {c.candidates[0].slice(0, 30) || tx('(빈 값)')}
                  </option>
                ))}
              </select>
            </label>
            <p>{tx('이 시드에서 찾은 위치 · {0}', selected.fields.map(fieldLabel).join(', '))}</p>
            <p>
              {validSeed
                ? tx('공통 시드 {0}', comparisonSeed)
                : tx('현재 씬의 고정 시드를 확인하세요.')}
              {draft.seedMode === 'random' && (
                <button
                  type="button"
                  onClick={() => {
                    setSeed(randomWorkspaceSeed());
                    onChange();
                  }}
                >{tx('새 시드')}</button>
              )}
            </p>
            <details>
              <summary>{tx('촬영 순서 · {0}장', selected.candidates.length)}</summary>
              <ol>
                {selected.candidates.slice(0, 60).map((v, i) => (
                  <li key={i}>{v.trim() || tx('(빈 값)')}</li>
                ))}
              </ol>
            </details>
            {selected.candidates.length > 60 && (
              <p>{tx('한 번에 60장까지 예약할 수 있습니다. 후보 수를 줄이세요.')}</p>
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
            >{tx('후보별 {0}장 예약 검토', selected.candidates.length)}</button>
          </>
        )}
      </fieldset>
    </section>
  );
}
