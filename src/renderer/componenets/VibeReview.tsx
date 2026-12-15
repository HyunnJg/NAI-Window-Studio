import { useLayoutEffect, useRef, useState } from 'react';
import { tx } from '../../interfaceLanguage';
import { ModelFields, useVibeModel } from './VibeProviderSettings';
import { Receipt } from './VibeUsage';
import { safeModel, type Usage } from '../../vibeProfiles';
import { providerLabels } from '../../recipeAssistant';
import { imageFormat, REFERENCE_LIMITS } from '../../workspaceReference';
import {
  criteria, imageModels, reviewLimit, reviewFileBytes, type ReviewSource,
  type Criterion, type ReviewFiles, type ReviewPreview, type Finding,
} from '../../vibeReview';
import type { OpenVibeTools } from '../generation/workspaceTools';
import VibeReviewActions from './VibeReviewActions';
import type { WorkspaceScene } from '../preview/workspaceDraft';
import type useVibeJournal from '../generation/useVibeJournal';
import { captureTurn, criterionNames, reviewRestore, type VibeBranch } from '../generation/vibeJournal';
import './VibeReview.css';
import { endMessage, useVibeRun } from '../generation/useVibeRun';
import type { VibeEnd } from '../../vibeThread';

const pageSize = 12;
type Item = { source: ReviewSource; file?: File };
type Tools = ReturnType<OpenVibeTools>;

async function hash(bytes: Uint8Array) {
  const data = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
}

async function read(item: Item, projectId?: string) {
  const s = item.source;
  if (item.file) return new Uint8Array(await item.file.arrayBuffer());
  if (!projectId || s.kind === 'file') throw Error();
  const client = window.electron.generation;
  const result = s.kind === 'result' ? await client.image(projectId, s.id) :
    await client.referenceImage(projectId, s.sceneId, 'reference', s.id);
  if (!result.ok) throw Error();
  return result.value;
}

function Picture({ item, projectId, page, onLoad }: {
  item?: Item; projectId?: string; page?: Uint8Array; onLoad?: () => void;
}) {
  const [url, setUrl] = useState('');
  useLayoutEffect(() => {
    let active = true;
    let objectUrl = '';
    setUrl('');
    async function load() {
      const bytes = page ?? await read(item!, projectId);
      if (item && await hash(bytes) !== item.source.sha256) throw Error();
      if (!active) return;
      objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: page ? 'image/jpeg' : 'image/' + imageFormat(bytes) }));
      setUrl(objectUrl);
    }
    load().catch(() => { if (active) setUrl('error'); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [item, projectId, page]);
  if (url === 'error') return <span role="alert">{tx('선택한 원본 이미지를 읽을 수 없습니다.')}</span>;
  return url ? <img src={url} onError={() => setUrl('error')} onLoad={onLoad}
    alt={item ? tx('결과 {0} 미리보기', item.source.number) : tx('전송할 비교표')} /> : <span>…</span>;
}

export default function VibeReview({ tools, onSettings, log, branch, scene, onBusy, choice }: {
  choice: ReturnType<typeof useVibeModel>;
  tools: Tools; onSettings: () => void; log: ReturnType<typeof useVibeJournal>;
  branch?: VibeBranch; scene: WorkspaceScene; onBusy: (busy: boolean) => void;
}) {
  const [{ projectId, revision, sources, unsavedReferences }] = useState(tools.reviewImages);
  const turn = branch?.source.review ? branch.source : undefined;
  const [restored] = useState(() => turn && reviewRestore(turn, sources));
  const last = useRef<string>();
  const [items, setItems] = useState<Item[]>(() => sources.map(source => ({ source })));
  const [page, setPage] = useState(0);
  const [base, setBase] = useState<number | undefined>(restored?.base);
  const [selected, setSelected] = useState<number[]>(restored?.selected ?? []);
  const [checks, setChecks] = useState<Criterion[]>(turn?.review?.criteria ?? ['face', 'outfit']);
  const [instruction, setInstruction] = useState(turn?.instruction ?? '');
  const { provider, model, options } = choice;
  const [usage, setUsage] = useState<Usage>();
  useLayoutEffect(() => setUsage(undefined), [choice.name, provider, model]);
  const [preview, setPreview] = useState<ReviewPreview>();
  const [loaded, setLoaded] = useState<Set<number>>(new Set());
  const [findings, setFindings] = useState<Finding[]>();
  const [original, setOriginal] = useState<Item>();
  const [busy, setBusy] = useState<'files' | 'prepare' | 'send'>();
  const [message, setMessage] = useState('');
  const job = useVibeRun(projectId);
  const [first,setFirst] = useState(false);
  const active = useRef('');
  const submitting = useRef(false);
  const client = window.electron.recipeAssistant.review;
  const byNumber = (n: number) => items.find(i => i.source.number === n)!;
  const chosen = base === undefined ? [] : [base, ...selected].map(byNumber);
  useLayoutEffect(() => {
    onBusy(!!busy);
    return () => onBusy(false);
  }, [busy, onBusy]);
  async function record(outcome: 'suggested' | 'cancelled' | 'failed', findings?: Finding[], end?:VibeEnd) {
    const entry = await captureTurn(scene, options, instruction, outcome);
    last.current = entry.id;
    log.record({ ...entry, end, review: {
      criteria: checks, findings,
      sources: chosen.map(({source}) => source.kind === 'file' ? {kind:'file', number:source.number} : source),
    } });
  }
  const label = (item: Item) => {
    const { kind, number } = item.source;
    return kind === 'result' ? tx('결과 {0}', number) :
      kind === 'reference' ? tx('참조 {0}', number) : tx('첨부 {0}', number);
  };
  // Only a prepared, unclaimed preview owns a ticket here. The run owns any IPC in flight.
  function releasePreview() {
    const id = active.current;
    active.current = '';
    if (id) client.cancel(id).catch(() => {});
  }
  useLayoutEffect(() => releasePreview, []);
  const back = () => {
    if (busy) { job.cancel(); return; }
    if (active.current) setMessage(endMessage('unsent'));
    releasePreview();
    setPreview(undefined);
    setFindings(undefined);
    setOriginal(undefined);
  };
  const attach = async (files: File[]) => {
    if (!files.length || busy) return;
    setMessage('');
    setBusy('files');
    try {
      const existing = items.filter(item => item.file);
      if (existing.length + files.length > reviewLimit + 1 ||
          existing.reduce((n, item) => n + item.file!.size, 0) + files.reduce((n, file) => n + file.size, 0) > reviewFileBytes)
        throw Error();
      const added: Item[] = [];
      for (const file of files) {
        if (file.size > REFERENCE_LIMITS.sourceBytes) throw Error();
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!imageFormat(bytes)) throw Error();
        added.push({ source: { number: items.length + added.length + 1, kind: 'file', sha256: await hash(bytes) }, file });
      }
      setPage(0);
      setItems([...added, ...items]);
    } catch {
      setMessage(tx('PNG·JPEG·WebP 파일을 확인하세요. 최대 25장, 한 장 32 MiB, 합계 48 MiB입니다.'));
    } finally { setBusy(undefined); }
  };

  async function submit() {
    if (provider === 'compatible' || submitting.current || !tools.isCurrent() ||
        !checks.length || !selected.length || !chosen.length) return;
    const id = preview ? active.current : crypto.randomUUID();
    if (!id) return;
    submitting.current = true;
    active.current = '';
    setMessage('');
    setFirst(false);
    setBusy(preview ? 'send' : 'prepare');
    if (!preview) setUsage(undefined);
    try {
      const done = await job.run(id,preview ? 'review' : 'prepare',key => client.cancel(key),async canSend => {
        const files: ReviewFiles = {};
        for (const item of chosen) if (item.file) files[item.source.number] = await read(item);
        if (!tools.isCurrent() || !canSend()) throw Error();
        if (preview) return client.send(preview.ticket,files);
        return client.prepare(id, { projectId, revision, provider, model, criteria:checks,
          customModel:!imageModels[provider].includes(model),
          reviewOptions:{ tier:options.tier, extraBody:options.extraBody, rates:options.rates },
          instruction, sources:chosen.map(i=>i.source) },files);
      });
      if (!done || !tools.isCurrent()) return;
      const {reply} = done;
      setUsage(reply.usage);
      if (!reply.ok) {
        // Local attachment reads may have failed before the one-use preview was claimed.
        if (preview && !reply.end) void client.cancel(id).catch(() => {});
        const stopped = reply.end === 'unsent' || reply.end === 'stopped';
        setMessage(reply.end ? endMessage(reply.end) : reply.message +
          ('attempted' in reply && reply.attempted ? ' ' + tx('이미 전송된 요청은 요금이 발생할 수 있습니다.') : ''));
        setPreview(undefined);
        await record(stopped ? 'cancelled' : 'failed',undefined,reply.end);
      } else if (Array.isArray(reply.value)) {
        setFirst(done.finishedFirst);
        setFindings(reply.value);
        await record('suggested',reply.value);
      } else {
        active.current = id;
        setLoaded(new Set());
        setPreview(reply.value);
      }
    } finally {
      setBusy(undefined);
      submitting.current = false;
    }
  }

  const originalView = original && <div className="vr-original">
    <button type="button" data-testid="review-back" onClick={() => setOriginal(undefined)}>← {tx('검수 결과')}</button>
    <strong>{label(original)}</strong>
    <Picture item={original} projectId={projectId} />
  </div>;
  const currentItems = items.slice(page * pageSize, (page + 1) * pageSize);
  return <div className="vibe-review">
    {!!restored?.missing && !preview && <p role="note">{tx('원래 자료 중 {0}개를 불러오지 못했습니다. 첨부와 비교 대상을 다시 확인하세요.',restored.missing)}</p>}
    <Receipt usage={usage} />
    {(busy === 'prepare' || preview) && <div className="vr-line" role="status" data-testid="review-progress">
      <strong>{findings ? '2/2' : preview ? '1/2' : '0/2'} · {findings
        ? first ? tx('중단보다 먼저 완료') : tx('검수 결과')
        : job.stopping ? tx('중단 요청 중…') : busy === 'send' ? tx('응답 대기 중…')
        : preview ? tx('확인 대기') : tx('비교표 미리보기')}</strong>
      {!preview && <span>{tx('기준 {0} · 비교 {1}장',base,selected.length)}</span>}
    </div>}
    {message && <p role="alert">{message}</p>}
    {!preview ? <>
      <div className="vr-grid">
        <div>
          <div className="vr-line">
            <strong>{tx('비교할 그림')}</strong>
            <label className="vr-file">{tx('파일 추가')}
              <input type="file" multiple accept="image/png,image/jpeg,image/webp" disabled={!!busy}
                onChange={e => { void attach(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
            </label>
          </div>
          <p>{tx('기준을 한 장 정하고 비교할 그림을 누르세요. 선별 표시는 바뀌지 않습니다.')}</p>
          {unsavedReferences && <p role="status">{tx('미저장 참조는 목록에서 제외했습니다. 사용하려면 프로젝트를 저장한 뒤 검수를 다시 여세요.')}</p>}
          {!items.length && <p>{tx('결과가 없으면 파일을 추가하세요.')}</p>}
          <div className="vr-cards">
            {currentItems.map(item => {
              const n = item.source.number;
              const baseline = n === base;
              const checked = selected.includes(n);
              return <div key={n} className={baseline ? 'vr-base' : checked ? 'vr-chosen' : ''}>
                <button type="button" data-testid={'review-target-' + n} aria-pressed={checked}
                  disabled={!!busy || baseline || (!checked && selected.length >= reviewLimit)}
                  onClick={() => setSelected(checked ? selected.filter(x => x !== n) : [...selected, n])}>
                  <Picture item={item} projectId={projectId} />
                  <span>{checked && '✓ '}{label(item)}</span>
                </button>
                <button type="button" data-testid={'review-base-' + n} aria-pressed={baseline}
                  disabled={!!busy} aria-label={tx('{0} 기준으로 선택', label(item))}
                  onClick={() => { setBase(baseline ? undefined : n); setSelected(selected.filter(x => x !== n)); }}>
                  {baseline ? tx('✓ 기준') : tx('기준으로')}
                </button>
              </div>;
            })}
          </div>
          {items.length > pageSize && <div className="vr-line">
            <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>{tx('이전')}</button>
            {page + 1} / {Math.ceil(items.length / pageSize)}
            <button type="button" disabled={(page + 1) * pageSize >= items.length} onClick={() => setPage(page + 1)}>{tx('다음')}</button>
          </div>}
        </div>
        <fieldset disabled={!!busy}>
          <ModelFields choice={choice} />
          <button type="button" onClick={onSettings}>{tx('API 키·연결 설정')}</button>
          <strong>{tx('검수 기준')}</strong>
          <div className="vr-line">{criteria.map(c => <label key={c}>
            <input type="checkbox" checked={checks.includes(c)}
              onChange={e => setChecks(e.target.checked ? [...checks, c] : checks.filter(v => v !== c))} />
            {tx(criterionNames[c])}</label>)}</div>
          <label>{tx('추가 요청 (선택)')}
            <textarea rows={3} maxLength={1000} value={instruction} onChange={e => setInstruction(e.target.value)}
              placeholder={tx('소매 색이 달라진 번호와 근거를 알려 주세요.')} />
          </label>
          <strong>{tx('기준 {0} · 비교 {1}/24장', base ?? '—', selected.length)}</strong>
          {!!selected.length && <div className="vr-line vr-numbers">{selected.map(n =>
            <button type="button" key={n} aria-label={tx('{0}번 제외', n)}
              onClick={() => setSelected(selected.filter(x => x !== n))}>{n} ×</button>)}</div>}
          <button className="vr-primary" type="button" data-testid="review-prepare"
            disabled={!!choice.optionError || !safeModel(model, provider) || !chosen.length || !selected.length || !checks.length} onClick={submit}>
            {busy ? tx('준비 중') : tx('비교표 미리보기')}
          </button>
          <small>{tx('미리보기는 이 PC에서 만들며 전송 전에 확인할 수 있습니다.')}</small>
        </fieldset>
      </div>
      {busy === 'prepare' && <button type="button" disabled={job.stopping} onClick={back}>{tx('{0} 중단',tx('비교표 미리보기'))}</button>}
    </> : <>
      <div className="vr-line">
        <strong>{providerLabels[provider]} · {model} {options.tier}</strong>
        {options.extraBody.trim() && <details><summary>{tx('고급 설정 · 추가 요청값 (JSON)')}</summary><code>{options.extraBody}</code></details>}
        <span>{tx('기준 {0} · 비교 {1}장 · 비교표 {2}장', base, selected.length, preview.pages.length)}</span>
        <span>{Math.ceil(preview.bytes / 1024)} KiB</span>
      </div>
      <p>{checks.map(c => tx(criterionNames[c])).join(' · ')}{instruction && ' — ' + instruction}</p>
      {findings ? <>
        <div className="vr-line" hidden={!!original}>
          <strong>{tx('검수 결과')}</strong>
          <button type="button" onClick={() => setOriginal(chosen[0])}>{tx('기준 {0} 원본', base)}</button>
          <button type="button" onClick={back}>{tx('다시 선택')}</button>
        </div>
        <VibeReviewActions
          onPicked={() => log.mark(last.current, 'picked')}
          pages={preview.pages}
          rows={findings.map(row => ({ ...row, source: byNumber(row.number).source }))}
          projectId={projectId} revision={revision} isCurrent={tools.isCurrent}
          original={originalView} onOriginal={n => setOriginal(byNumber(n))}
          onRetry={n => { back(); setSelected([n]); }} />
      </> : <>
        <p>{tx('아래 비교표와 검수 기준·추가 요청만 보냅니다. 초안 대화와 공통 지침은 보내지 않습니다.')}</p>
        <div className="vr-pages" data-testid="review-pages">
          {preview.pages.map((bytes, i) => <Picture key={i} page={bytes}
            onLoad={() => setLoaded(prev => new Set(prev).add(i))} />)}
        </div>
        <div className="vr-line">
          <button type="button" data-testid="review-cancel" disabled={job.stopping} onClick={back}>{busy ? tx('{0} 중단',tx('이미지 검수')) : tx('다시 선택')}</button>
          <button type="button" className="vr-primary" data-testid="review-send"
            disabled={!!busy || loaded.size !== preview.pages.length} onClick={submit}>
            {busy ? tx('응답 대기 중…') : tx('AI에 전송 (API 1회)')}</button>
          <small>{tx('이미 전송된 요청은 요금이 발생할 수 있습니다.')}</small>
        </div>
      </>}
    </>}
  </div>;
}
