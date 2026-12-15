import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { tx } from '../../interfaceLanguage';
import { reviewLayout, targetsPerSheet, type Finding, type ReviewSource } from '../../vibeReview';
import type { ProjectClient, ProjectImage } from '../../workspaceProject';
import { projectErrorMessage } from '../projects/projectController';
import { additionalPicks, retakePlan, reviewTargets, unpickedTargets, verifyReviewTargets, type ReviewResult } from '../generation/reviewActions';
import ThumbnailQueue from '../generation/thumbnailQueue';
import { Thumbnail } from './ConnectedImageHistory';
import WorkspaceImagePicker from './WorkspaceImagePicker';
import OriginalComparison, { type ComparisonSource } from './OriginalComparison';

interface Destinations {
  images: ProjectImage[];
  scenes: Map<string, string>;
  refreshPicks: () => void;
  mask: (image: ProjectImage, source: Blob, width: number, height: number) => void;
  preview: (ids: string[], count: number, current: () => boolean) => void;
}

// Only local review controls can invoke these callbacks. No action names are parsed from AI output.
export const ReviewWorkspace = createContext<Destinations | null>(null);

const verdictNames = { same: '일치', different: '차이 있음', uncertain: '판단 어려움' } as const;
type Row = Finding & { source: ReviewSource };

export default function VibeReviewActions({
  rows, pages, projectId, revision, isCurrent, original, onOriginal, onRetry, onPicked,
}: {
  onPicked: () => void;
  rows: Row[];
  pages: Uint8Array[];
  projectId?: string;
  revision?: string;
  isCurrent: () => boolean;
  original?: ReactNode;
  onOriginal: (n: number) => void;
  onRetry: (n: number) => void;
}) {
  const workspace = useContext(ReviewWorkspace);
  const [selected, setSelected] = useState<string[]>([]);
  const [picks, setPicks] = useState<Set<string>>();
  const [picksFailed, setPicksFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [count, setCount] = useState<string>();
  const [error, setError] = useState('');
  const [picker, setPicker] = useState<{
    opener: HTMLButtonElement; images: ProjectImage[]; staged: Set<string>;
  }>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const alive = useRef(false);
  const current = () => alive.current && isCurrent();
  const [queue] = useState(() => new ThumbnailQueue());
  const [urls, setUrls] = useState<string[]>([]);
  useLayoutEffect(() => {
    const next = pages.map(page => URL.createObjectURL(new Blob([new Uint8Array(page)], { type: 'image/jpeg' })));
    setUrls(next);
    return () => next.forEach(url => URL.revokeObjectURL(url));
  }, [pages]);
  const client = window.electron.generation;
  const projects: ProjectClient = window.electron.projects;
  const loaders = useMemo(() => new Map(picker?.images.map(i =>
    [i.id, () => client.image(projectId!, i.id, revision)])), [picker?.images, projectId, revision, client]);

  const sources = rows.map(r => r.source).filter((s): s is ReviewResult => s.kind === 'result');
  const readPicks = async () => {
    const reply = await projects.resultPicks(projectId!);
    if (!current()) throw Error(tx('프로젝트가 변경되었습니다.'));
    if (!reply.ok) throw Error(projectErrorMessage(reply.code));
    return new Set(reply.value);
  };
  useLayoutEffect(() => {
    alive.current = true;
    let ignore = false;
    setPicks(undefined);
    setPicksFailed(false);
    if (projectId && sources.length) {
      void readPicks().then(value => { if (!ignore) setPicks(value); }).catch(() => {
        if (!ignore) setPicksFailed(true);
      });
    }
    return () => { ignore = true; alive.current = false; };
  }, [projectId, revision, reload]);
  const choose = (ids: string[]) => { setSelected(ids); setCount(undefined); setError(''); };
  const images = workspace?.images ?? [];
  const chosen = images.filter(image => selected.includes(image.id));
  const plan = workspace && chosen.length === selected.length
    ? retakePlan(chosen, [...workspace.scenes.keys()], count) : undefined;
  const missing = picks ? unpickedTargets(chosen, images, picks) : [];
  const newCount = additionalPicks(chosen, picks).length;
  // Already picked cuts are still useful as comparison references. This path has no write action.
  const originalFor = (image: ProjectImage): ComparisonSource => {
    const source = sources.find(s => s.id === image.id);
    return {
      id:image.id, number:source?.number ?? 0,
      load:async () => {
        if (!projectId || !revision || !current() || !source || source.sha256 !== image.sha256) throw Error();
        const reply = await client.image(projectId,image.id,revision);
        if (!current()) throw Error();
        return reply;
      },
    };
  };

  const act = async (ids: string[], run: (records: ProjectImage[], bytes: Uint8Array) => void | Promise<void>) => {
    if (lock.current || !workspace || !projectId || !revision || !current()) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const records = reviewTargets(sources.filter(s => ids.includes(s.id)), images);
      if (records.length !== ids.length) throw Error(tx('프로젝트가 변경되었습니다.'));
      const bytes = await verifyReviewTargets(projectId, revision, records, client, current);
      if (current()) await run(records, bytes);
    } catch (e) {
      if (current()) setError((e as Error).message || tx('프로젝트가 변경되었습니다.'));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const openPicker = (opener: HTMLButtonElement) => act(selected, async records => {
    const saved = await readPicks();
    setPicks(saved);
    const fresh = additionalPicks(records, saved);
    if (!fresh.length) { setError(tx('추가할 컷이 없습니다. 현재 선별을 확인하세요.')); return; }
    setPicker({ opener, images: fresh, staged: new Set(fresh.map(i => i.id)) });
  });
  const addPicks = () => {
    if (!picker || !picker.staged.size) return;
    const ids = [...picker.staged];
    void act(ids, async () => {
      // Add only the checked delta. The store merges with the latest human picks under its project lock.
      const reply = await projects.setResultPicks(projectId!, revision!, ids, true);
      if (!reply.ok) throw Error(projectErrorMessage(reply.code));
      onPicked();
      workspace!.refreshPicks();
      if (!current()) return;
      setPicks(new Set(reply.value));
      setPicker(undefined);
      choose([]);
    });
  };
  const openMask = (id: string) => act([id], async ([image], bytes) => {
    const source = new Blob([new Uint8Array(bytes)], { type: 'image/png' });
    const bitmap = await createImageBitmap(source);
    try {
      if (current()) workspace!.mask(image, source, bitmap.width, bitmap.height);
    } finally { bitmap.close(); }
  });

  if (original) return <>{original}</>;
  return <>
    {workspace && !!sources.length && <section className="vr-actions">
      <div className="vr-line">
        <strong>{tx('후보 {0}장', selected.length)}</strong>
        <button type="button" disabled={busy || !picks} data-testid="review-matches"
          onClick={() => choose(rows.flatMap(r => r.source.kind === 'result' && r.verdict === 'same' &&
            !picks?.has(r.source.id) ? [r.source.id] : []))}>{tx('미선별 일치 컷 선택')}</button>
        <button type="button" disabled={busy || !selected.length} onClick={() => choose([])}>{tx('선택 해제')}</button>
        <button type="button" disabled={busy || !picks || !newCount} onClick={e => openPicker(e.currentTarget)}
          data-testid="review-picker">{tx('선별기에서 확인 ({0}장)', newCount)}</button>
        {selected.length === 2 && chosen.length === 2 &&
          <OriginalComparison sources={chosen.map(originalFor)} disabled={busy}
            key={JSON.stringify([projectId,revision,selected])} />}
      </div>
      {!!selected.length && <div className="vr-line">
        <button type="button" onClick={() => choose(missing)} disabled={busy || !picks || missing.length === selected.length}
          data-testid="review-unpicked">{tx('선별 없는 씬만 남기기 ({0}장)', missing.length)}</button>
        {plan ? <>
          <label>{tx('씬당 장수')}
            <input type="number" min={1} max={60} value={plan.repeats} disabled={busy}
              onChange={e => setCount(e.target.value)} data-testid="review-count" />
          </label>
          <button type="button" className="vr-primary" data-testid="review-retake"
            disabled={busy || !plan.total} onClick={() => act(selected,
              () => workspace.preview(plan.ids, Number(plan.repeats), current))}>
            {tx('재촬영 미리보기 · {0}씬 × {1}장 = {2}장', plan.ids.length, plan.repeats || '—', plan.total)}
          </button>
          <small>{plan.total ? tx('원래 씬의 현재 설정을 사용합니다. 촬영 전 입력과 시드를 확인하세요.')
            : tx('씬당 장수를 정하세요. 한 번에 총 60장까지 가능합니다.')}</small>
        </> : <span>{tx('이 컷의 원본 씬을 찾을 수 없습니다.')}</span>}
      </div>}
      <small>{tx('후보 체크는 선별 기록을 바꾸지 않습니다. AI 판정은 참고용입니다.')}</small>
      {picksFailed && <div role="alert" className="vr-line">
        {tx('선별 목록을 읽지 못했습니다.')}
        <button type="button" disabled={busy} onClick={() => setReload(v => v + 1)}>{tx('선별 다시 읽기')}</button>
      </div>}
    </section>}
    {error && !picker && <p role="alert">{error}</p>}
    {rows.map((row, index) => {
      const page = Math.floor(index / targetsPerSheet);
      const layout = reviewLayout(rows.length, page);
      const tile = layout.target(index % targetsPerSheet);
      const { source, number } = row;
      const id = source.kind === 'result' ? source.id : undefined;
      const image = id ? images.find(i => i.id === id && i.sha256 === source.sha256) : undefined;
      const scene = image && workspace?.scenes.get(image.sceneId);
      return <div key={number} className="vr-finding">
        <button type="button" disabled={busy} className="vr-thumb" data-testid={'review-original-' + number}
          onClick={() => onOriginal(number)}>
          {urls[page] && <svg aria-hidden="true" width={tile.width} height={tile.height}
            viewBox={[tile.x, tile.y, tile.width, tile.height].join(' ')}>
            <image href={urls[page]} width={layout.sheetWidth} height={layout.height} />
          </svg>}
          {tx('{0}번 원본', number)}
        </button>
        <div>
          {image && <label><input type="checkbox" disabled={busy} checked={selected.includes(image.id)}
            data-testid={'review-select-' + number}
            onChange={e => choose(e.target.checked ? [...selected, image.id] : selected.filter(i => i !== image.id))} />
            {tx('{0}번 후보', number)}</label>}
          <strong>{tx('AI 판정 · {0}', tx(verdictNames[row.verdict]))}</strong>
          {image && <small>{scene} {picks?.has(image.id) && tx('✓ 기존 선별')}</small>}
          {!id && <small>{tx('참조·첨부는 원본 확인과 재검수만 가능합니다.')}</small>}
          <p>{row.reason}</p>
        </div>
        <div>
          {image && scene && <button type="button" disabled={busy} data-testid={'review-mask-' + number}
            onClick={() => openMask(image.id)}>{tx('부분 수정')}</button>}
          <button type="button" disabled={busy} data-testid={'review-only-' + number}
            onClick={() => onRetry(number)}>{tx('이 컷만 다시 선택')}</button>
        </div>
      </div>;
    })}
    {picker && <WorkspaceImagePicker
      original={originalFor} revision={revision}
      images={picker.images} opener={picker.opener} disabled={busy} error={error}
      onClose={() => { setPicker(undefined); setError(''); }}
      picks={picker.staged} onAddPicks={addPicks}
      onPick={(ids, add) => {
        const staged = new Set(picker.staged);
        ids.forEach(id => { if (add) staged.add(id); else staged.delete(id); });
        setPicker({ ...picker, staged });
      }}
      renderCard={(image, marked, toggle, disabled, mode) =>
        <Thumbnail key={image.id} image={image} number={sources.find(s => s.id === image.id)!.number}
          selected={false} selectedURL="" load={loaders.get(image.id)!} queue={queue}
          marked={marked} editingPicks mode={mode} onSelect={toggle} actionLabel="" disabled={!!disabled} />}
    />}
  </>;
}
