import { useState } from 'react';
import { tx } from '../../interfaceLanguage';
import { metrics, type MonthRow, type Usage } from '../../vibeProfiles';
import { providerLabels } from '../../recipeAssistant';

function cost(value: number) {
  if (value > 0 && value < 0.000001) return '< $0.000001';
  return '$' + Number(value.toFixed(6));
}
export function Receipt({ usage }: { usage?: Usage }) {
  if (!usage) return null;
  const price = usage.reported !== undefined ? tx('보고 비용 {0}', cost(usage.reported))
    : usage.estimated !== undefined ? tx('추정 비용 {0}', cost(usage.estimated)) : tx('비용 미확인');
  return <div data-testid="vibe-receipt" className="vp-receipt">
    <strong>{tx('응답 모델 {0}', usage.model ?? tx('미확인'))}</strong>
    <span>{tx('입력 {0} · 출력 {1} · 캐시 읽기 {2}', usage.input ?? '—', usage.output ?? '—', usage.cached ?? '—')}</span>
    <strong>{price}</strong>
  </div>;
}

export function MonthlyUsage() {
  const [summary, setSummary] = useState<{rows: MonthRow[]; saved: boolean}>();
  const [month, setMonth] = useState('');
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const refresh = async () => {
    setLoading(true);
    try {
      const result = await window.electron.recipeAssistant.months();
      setSummary(result);
      setError(!result);
    } catch { setError(true); }
    finally { setLoading(false); }
  };
  const rows = summary?.rows ?? [];
  const months = [...new Set(rows.map(r => r.month))].sort().reverse();
  const selected = months.includes(month) ? month : months[0];
  const visible = rows.filter(r => r.month === selected);
  const calls = visible.reduce((n, r) => n + r.calls, 0);
  const subtotal = (key: 'reported' | 'estimated') => {
    const count = visible.reduce((n, r) => n + r[key].count, 0);
    const sum = visible.reduce((n, r) => n + r[key].sum, 0);
    return count ? cost(sum) + ' (' + count + '/' + calls + ')' : '—';
  };
  const task = { draft: tx('컷 초안'), revision: tx('수정안'), review: tx('이미지 검수'), probe: tx('연결 확인') };
  const labels = [tx('입력 토큰'), tx('출력 토큰'), tx('캐시 읽기'), tx('보고 비용'), tx('추정 비용')];
  return <details className="vp-months" data-testid="usage-months" onToggle={e => { if (e.currentTarget.open) void refresh(); }}>
    <summary>{tx('바이브 API 월별 사용량')}</summary>
    <p>{tx('이 PC에서 전송한 요청 기준입니다. 취소·실패한 호출도 포함하며 NovelAI 촬영 Anlas와 별개입니다.')}</p>
    <div className="vr-line">{months.length > 0 && <select aria-label={tx('조회 월')} value={selected}
      onChange={e => setMonth(e.target.value)}>{months.map(m => <option key={m}>{m}</option>)}</select>}
      <button type="button" disabled={loading} onClick={refresh}>{tx('새로고침')}</button>
    </div>
    {error || summary && !summary.saved ? <p role="alert">{tx('사용량을 읽거나 저장하지 못해 일부 기록이 빠질 수 있습니다.')}</p>
      : summary && !rows.length && <p>{tx('아직 전송한 요청이 없습니다.')}</p>}
    {!!selected && <>
      <div className="vp-receipt">
        <strong>{tx('{0}회 호출', calls)}</strong>
        <span>{tx('보고 비용 {0}', subtotal('reported'))}</span>
        <span>{tx('추정 비용 {0}', subtotal('estimated'))}</span>
      </div>
      <small>{tx('괄호는 보고 건수 / 호출 수입니다. — 표시는 미확인입니다. 캐시 읽기는 입력에 포함됩니다.')}</small>
      {visible.map(r =>
        <div className="vp-totals" key={JSON.stringify([r.provider, r.model, r.task])}>
          <strong>{providerLabels[r.provider]} · {r.model} · {task[r.task]} · {tx('{0}회 호출', r.calls)}</strong>
          <dl>{metrics.map((key,i) => {
            const { sum, count } = r[key];
            return <div key={key}><dt>{labels[i]}</dt><dd>{count ?
              (key === 'reported' || key === 'estimated' ? cost(sum) : sum.toLocaleString()) : '—'}
              {count < r.calls && ' (' + count + '/' + r.calls + ')'}</dd></div>;
          })}</dl>
        </div>)}
    </>}
  </details>;
}
