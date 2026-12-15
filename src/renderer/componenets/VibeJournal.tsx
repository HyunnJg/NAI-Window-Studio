import { useEffect, useMemo, useState } from 'react';
import { tx } from '../../interfaceLanguage';
import { providerLabels, type SuggestedCut } from '../../recipeAssistant';
import type { VibeTurn } from '../../vibeThread';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import { branchAt, criterionNames, fingerprint, profileHash, reviewRestore, scopeNames, type VibeBranch } from '../generation/vibeJournal';
import type { Profile } from '../../vibeProfiles';
import type { ReviewSource } from '../../vibeReview';
import type useVibeJournal from '../generation/useVibeJournal';
import { savedModels } from '../generation/useVibeModel';
import type { OpenVibeTools } from '../generation/workspaceTools';
import './VibeJournal.css';
import { endLabels } from '../generation/useVibeRun';

type Journal = ReturnType<typeof useVibeJournal>;
type Tools = ReturnType<OpenVibeTools>;
const actions = { edited:'초안에 반영', applied:'작업실에 적용', picked:'선별에 추가', discarded:'버림', undone:'되돌림' } as const;
const states = { suggested:'AI 제안', failed:'실패', cancelled:'취소' } as const;

function useModelSummary(open: boolean, profile: Profile) {
  const { provider, model, tier, connection, extraBody } = profile;
  const [summary, setSummary] = useState<VibeTurn['model']>();
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    profileHash({ connection, extraBody }).then(optionsHash => {
      if (live) setSummary({ provider, model, tier, optionsHash });
    });
    return () => { live = false; };
  }, [open, provider, model, tier, connection, extraBody]);
  return summary;
}

function Entry({ turn, selected, scene, hash, sources, active, fork }: {
  turn: VibeTurn; selected: string; scene?: WorkspaceScene; hash?: string; sources: ReviewSource[];
  active?: VibeTurn['model']; fork?: () => void;
}) {
  const changed = scene?.name !== turn.sceneName || (hash && hash !== turn.sceneHash);
  const { provider, model, tier } = turn.model;
  const { review, suggestion } = turn;
  const missing = review ? reviewRestore(turn,sources).missing : 0;
  const different = active && (provider !== active.provider || model !== active.model ||
    tier !== active.tier || active.optionsHash !== turn.model.optionsHash);
  return <article>
    <div className="vj-line">
      <strong>{review ? tx('이미지 검수') : turn.target ? tx('수정안') : tx('컷 초안')}</strong>
      <span>{tx(turn.end ? endLabels[turn.end] : states[turn.outcome])}{turn.action && ' · ' + tx(actions[turn.action])}</span>
      {suggestion && <span>{tx('{0}컷', suggestion.cuts.length)}</span>}
      {fork && <button type="button" data-testid="turn-fork" onClick={fork}>
        {turn.outcome === 'suggested' ? tx('여기서 분기') : tx('이 단계만 다시 검토')}
      </button>}
    </div>
    <p className="vj-summary">{turn.instruction || tx('이미지 검수')}</p>
    <small>{turn.sceneName.trim() || tx('이름 없는 씬')} · {providerLabels[provider]} · {model} {tier}</small>
    <div className="vj-notes">
      {!scene ? tx('씬이 삭제되었습니다.') : changed ? tx('씬 내용이 변경되었습니다.') :
        turn.sceneId !== selected ? tx('다른 씬의 기록입니다.') : ''}
      {different && ' ' + tx('현재 모델 설정과 다릅니다.')}
      {!!missing && ' ' + tx('다시 선택할 자료 {0}개',missing)}
    </div>
    <details>
      <summary>{tx('작업 상세')}</summary>
      <p>{turn.instruction}</p>
      {turn.target && <small>{tx('작업 대상')} · {turn.target.id} · {tx(scopeNames[turn.target.editable])}</small>}
      {suggestion?.cuts.map((row,i) => <p key={i}><b>{row.name}</b> {[row.setting,row.emotion].filter(Boolean).join(', ')}</p>)}
      {review && <p>{review.criteria.map(c => tx(criterionNames[c])).join(' · ')} · {review.sources.map(x=>x.number).join(', ')}</p>}
      {review?.findings?.map(row => <p key={row.number}>#{row.number} · {tx(row.verdict === 'same' ? '일치' :
        row.verdict === 'different' ? '차이 있음' : '판단 어려움')} · {row.reason}</p>)}
    </details>
  </article>;
}

export default function VibeJournal({ log, tools, scene, scenes, rows, disabled, openBranch, refresh, draft, review }: {
  draft: Profile; review: Profile;
  log:Journal; tools:Tools; scene:WorkspaceScene; scenes:WorkspaceScene[]; rows:SuggestedCut[];
  disabled:boolean; openBranch?: (branch:VibeBranch) => void; refresh:number;
}) {
  const [title,setTitle] = useState('');
  const [selected,setSelected] = useState('');
  const [confirm,setConfirm] = useState(false);
  const [open,setOpen] = useState(false);
  const [preparing,setPreparing] = useState(false);
  const [omit,setOmit] = useState<string[]>([]);
  const snapshot = log.saved.find(t => t.id === selected);
  const turns = snapshot?.turns ?? log.entries;
  const chosen = turns.filter(t => !omit.includes(t.id));
  const [hashes,setHashes] = useState(new Map<string,string>());
  const currentDraft = useModelSummary(open,draft);
  const currentReview = useModelSummary(open,review);
  const sources = useMemo(() => open && tools.isCurrent() ? tools.reviewImages().sources : [],[tools,open]);
  // Read local metadata once per displayed conversation, without fetching any image.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    const ids = new Set(turns.map(t => t.sceneId));
    Promise.all(scenes.filter(s => ids.has(s.id)).map(async s =>
      [s.id, await fingerprint(s.draft)] as const)).then(list => { if (live) setHashes(new Map(list)); });
    return () => { live = false; };
  }, [open,scenes,turns,refresh]);
  const select = (id:string) => {
    setSelected(id); setConfirm(false); setTitle(''); setOmit([]); log.clearMessage();
  };
  useEffect(() => { if (open) void log.sync(); }, [open,refresh]);
  async function fork(i:number) {
    if (!openBranch || !tools.isCurrent()) return;
    setPreparing(true);
    try {
      const profiles = turns[i].review ? [review,...savedModels('review')] : [draft,...savedModels('draft')];
      const branch = await branchAt(turns,i,scene,rows,profiles);
      if (tools.isCurrent()) openBranch(branch);
    } finally { setPreparing(false); }
  }
  return <details className="vj-panel" data-testid="vibe-journal"
    onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{tx('임시 대화 · {0}건',log.entries.length)} · {tx('저장한 대화')}</summary>
    {open && <fieldset disabled={disabled || log.busy || preparing}>
      <div className="vj-line">
        <select aria-label={tx('저장한 대화')} data-testid="thread-list" value={snapshot?.id ?? ''} onChange={e=>select(e.target.value)}>
          <option value="">{tx('현재 임시 대화')}</option>
          {log.saved.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
        {snapshot && <button type="button" data-testid="thread-delete" onClick={async()=>{
          if (!confirm) setConfirm(true);
          else if (await log.sync({op:'delete',id:snapshot.id})) select('');
        }}>{confirm ? tx('대화 삭제 확인') : tx('삭제')}</button>}
        {confirm && <button type="button" onClick={()=>setConfirm(false)}>{tx('취소')}</button>}
      </div>
      <small>{tx('닫으면 임시 대화는 사라집니다. 선택한 요청문·제안·검수 결과·모델과 작업 상태만 이 프로젝트에 저장합니다.')}</small>
      <small>{tx('공통 지침·키·원본 이미지·요청 전문·실행 권한은 저장하지 않습니다. 대화는 프로젝트 백업에서 제외됩니다.')}</small>
      {log.id ? <div className="vj-line">
        <input aria-label={tx('대화 이름')} placeholder={tx('대화 이름')} maxLength={80} data-testid="thread-title"
          value={title} onChange={e=>setTitle(e.target.value)} />
        <button type="button" disabled={!title.trim() || !chosen.length || chosen.length > 100} data-testid="thread-save"
          onClick={async()=>{ if (await log.save(title.trim(), chosen, !snapshot)) setTitle(''); }}>
          {snapshot ? tx('선택 복제 ({0})',chosen.length) : tx('선택 저장 ({0})',chosen.length)}
        </button>
      </div> : <p>{tx('프로젝트를 먼저 저장하세요.')}</p>}
      {chosen.length > 100 && <small>{tx('한 대화에 100건까지 선택하세요.')}</small>}
      {log.message && <small role="status">{log.message}</small>}
      <div className="vj-list">
        {turns.map((turn,i)=><div className="vj-item" key={turn.id}>
          <input type="checkbox" aria-label={tx('{0}번째 작업 포함',i+1)} checked={!omit.includes(turn.id)}
            onChange={e=>setOmit(e.target.checked ? omit.filter(x=>x!==turn.id) : [...omit,turn.id])} />
          <Entry turn={turn} selected={scene.id} scene={scenes.find(s => s.id === turn.sceneId)}
            hash={hashes.get(turn.sceneId)} sources={sources} active={turn.review ? currentReview : currentDraft}
            fork={openBranch && (()=>void fork(i))} />
        </div>)}
      </div>
    </fieldset>}
  </details>;
}
