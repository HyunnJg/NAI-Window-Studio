import { tx } from '../../interfaceLanguage';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEventHandler, ReactNode } from 'react';
import type { ProjectImage } from '../../workspaceProject';
import { usePickerSelection } from './usePickerSelection';
import OriginalComparison, { type ComparisonSource } from './OriginalComparison';

export type ResultCardRenderer = (
  image: ProjectImage,
  marked: boolean,
  choose: () => void,
  disabled?: boolean,
  mode?: PickerMode,
) => ReactNode;

interface DialogProps {
  title: string;
  summary: string;
  opener: HTMLButtonElement;
  locked?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
  onClose: () => void;
  children: ReactNode;
}

function ResultDialog({
  title,
  summary,
  opener,
  locked,
  onKeyDown,
  onClose,
  children,
}: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  // The grid must be visible before the parent restores its scroll position.
  useLayoutEffect(() => {
    const element = dialog.current;
    const list = opener.closest(
      '.workspace-result-scroll, .result-trash-history',
    );
    const scroll = list?.scrollTop;
    element?.showModal();
    return () => {
      element?.close();
      if (opener.isConnected) opener.focus({ preventScroll: true });
      if (list && scroll !== undefined) list.scrollTop = scroll;
    };
  }, [opener]);
  return (
    <dialog
      ref={dialog}
      className="workspace-image-picker"
      aria-label={title}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!locked) onClose();
      }}
    >
      <header>
        <strong>{title}</strong>
        <span>{summary}</span>
        <button type="button" disabled={locked} onClick={onClose}>{tx('닫기')}</button>
      </header>
      {children}
    </dialog>
  );
}

interface GalleryProps {
  images: ProjectImage[];
  renderCard: ResultCardRenderer;
  opener: HTMLButtonElement;
  onClose: () => void;
}

type BatchAction = (ids: string[]) => Promise<string | undefined>;

export type PickerMode = 'pick' | 'compare' | 'batch' | 'restore';

interface Props extends GalleryProps {
  original: (image: ProjectImage) => ComparisonSource;
  savedScroll?: { current: number };
  initialMode?: 'pick' | 'batch';
  restore?: boolean;
  locked?: boolean;
  onApply?: BatchAction;
  onRemove?: BatchAction;
  picks?: Set<string>;
  revision?: string;
  onPick?: (ids: string[], picked: boolean) => void;
  onAddPicks?: () => void;
  disabled?: boolean;
  error?: string;
  onRetry?: () => void;
  onZip?: (button: HTMLButtonElement) => void;
}

function useBatchActions({
  restore, locked, onApply, onRemove, onClose, picks, revision,
}: Props, active: boolean, visible: string[]) {
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const lastPicks = useRef(picks);
  useLayoutEffect(() => {
    if (restore || !picks) return;
    const previous = lastPicks.current;
    lastPicks.current = picks;
    if (!previous) return;
    // Keep intentional cleanup of older picks. Only a newly saved pick vetoes a target.
    setSelection(current => {
      const next = new Set(current);
      for (const id of current) {
        if (picks.has(id) && !previous.has(id)) next.delete(id);
      }
      return next.size === current.size ? current : next;
    });
  }, [picks, restore]);
  const [receipt, setReceipt] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState<{ message: string; retry: '선택 영구 삭제' | '복원' | '휴지통으로 이동' }>();
  const [confirmation, setConfirmation] = useState<string>();
  const ids = useMemo(() => visible.filter(id => selection.has(id)), [visible, selection]);
  useEffect(() => {
    if (ids.length !== selection.size) setSelection(new Set(ids));
  }, [ids, selection]);
  const picked = ids.filter(id => picks?.has(id));
  const unpicked = picks && visible.filter(id => !picks.has(id));
  const busy = locked || !!pending;
  const canRemove = !restore && !!onRemove && !!picks && ids.length > 0;
  // A changed project, filter or pick invalidates the previous review, even at the same count.
  const scope = JSON.stringify([revision, visible, ids, picked]);
  const confirming = active && !!canRemove && confirmation === scope;
  useEffect(() => {
    if (!confirming) setConfirmation(undefined);
  }, [confirming]);

  function select(next: string[]) {
    setSelection(new Set(next));
    setReceipt('');
    setError(undefined);
  }

  async function apply(remove: boolean) {
    if (busy || !ids.length || (remove && !confirming)) return;
    const action = remove ? onRemove : onApply;
    if (!action) return;
    setConfirmation(undefined);
    setError(undefined);
    const retry = remove ? '선택 영구 삭제' : restore ? '복원' : '휴지통으로 이동';
    setPending(remove
      ? tx('{0}장을 영구 삭제하는 중…', ids.length)
      : restore
        ? tx('원본 PNG를 확인하고 {0}장을 복원하는 중…', ids.length)
        : tx('{0}장을 휴지통으로 옮기는 중…', ids.length));
    try {
      const failure = await action(ids);
      if (failure) setError({ message: failure, retry });
      else if (restore || ids.length === visible.length) onClose();
      else {
        select([]);
        setReceipt(remove ? tx('{0}장 영구 삭제 완료', ids.length) : tx('{0}장 휴지통으로 이동 완료', ids.length));
      }
    } catch {
      setError({ message: tx('처리하지 못했습니다.'), retry });
    } finally {
      setPending('');
    }
  }

  function change(targets: string[], add: boolean) {
    const next = new Set(ids);
    for (const id of targets) {
      if (add) next.add(id);
      else next.delete(id);
    }
    select([...next]);
  }

  const controls = (
    <>
      {confirming ? (
        <div key="confirm-removal" className="result-list-actions batch-remove-confirm">
          <p role="alert">{tx('선택한 {0}장(', ids.length)}{picked.length
              ? <strong>{tx('선별 {0}장 포함', picked.length)}</strong>
              : tx('선별 0장')}{tx(')을 영구 삭제할까요?')}<br />{tx('휴지통을 거치지 않습니다. 프로젝트 이력과 원본 파일은 남습니다.')}</p>
          <button type="button" data-testid="batch-remove-cancel" autoFocus
            onClick={() => setConfirmation(undefined)}>{tx('취소')}</button>
          <button type="button" data-testid="batch-remove-confirm" className="batch-remove-submit" disabled={busy}
            onClick={() => apply(true)}>{tx('{0}장 영구 삭제', ids.length)}</button>
        </div>
      ) : (
        <div className="result-list-actions">
          <button type="button" disabled={busy || !visible.length}
            onClick={() => select(ids.length === visible.length ? [] : visible)}>
            {ids.length === visible.length ? tx('선택 해제') : tx('전체 선택')}
          </button>
          <button type="button" data-testid="batch-invert" disabled={busy || !visible.length}
            onClick={() => select(visible.filter(id => !selection.has(id)))}>{tx('선택 반전')}</button>
          {!restore && (
            <button type="button" data-testid="batch-unpicked" disabled={busy || !unpicked?.length}
              onClick={() => unpicked && select(unpicked)}>{tx('미선별 컷 선택')}{unpicked && tx(' ({0}장)', unpicked.length)}
            </button>
          )}
          <button type="button" data-testid="apply-result-batch" disabled={busy || !ids.length}
            onClick={() => apply(false)}>{restore ? tx('{0}장 복원', ids.length) : tx('{0}장 휴지통으로 이동', ids.length)}
          </button>
          {!restore && onRemove && (
            <button type="button" data-testid="batch-remove" className="batch-remove"
              disabled={busy || !canRemove}
              onClick={() => { setError(undefined); setConfirmation(scope); }}>{tx('선택 영구 삭제')}</button>
          )}
        </div>
      )}
      <div role="status">{pending || receipt}</div>
      {error && <p role="alert">{tx('{0} 남은 대상 {1}장', error.message, ids.length)}{ids.length > 0 && !busy && (error.retry !== '선택 영구 삭제' || canRemove) &&
          tx(' · ‘{0}’ 버튼으로 다시 시도하세요.', tx(error.retry))}
      </p>}
    </>
  );
  return { controls, selection, change, busy, confirming };
}

export default function WorkspaceImagePicker(props: Props) {
  const { images, renderCard, opener, onClose, onPick, onZip, onRetry, error, disabled, picks } = props;
  const [mode, setMode] = useState<PickerMode>(
    props.restore ? 'restore' : props.initialMode ?? (onPick ? 'pick' : 'batch'),
  );
  const organizing = mode === 'batch' || mode === 'restore';
  const visible = useMemo(() => images.map(image => image.id), [images]);
  const batch = useBatchActions(props, organizing, visible);
  const loadingPicks = !picks && !error;
  const busy = organizing ? batch.busy : !!disabled;
  const [comparison, setComparison] = useState<string[]>([]);
  const candidates = comparison.filter(id => images.some(image => image.id === id));
  const paired = mode === 'compare' && candidates.length === 2;
  const shown = paired
    ? candidates.map(id => images.find(image => image.id === id)!)
    : images;
  const marked = organizing ? batch.selection : picks ?? new Set<string>();
  const selection = usePickerSelection(
    visible, marked,
    !busy && !batch.confirming && (organizing || (mode === 'pick' && !!picks && !error)),
    organizing ? batch.change : (ids, picked) => onPick?.(ids, picked), mode,
  );
  const grid = useRef<HTMLDivElement>(null);
  const localScroll = useRef(0);
  const scroll = props.savedScroll ?? localScroll;
  useLayoutEffect(() => {
    if (!paired && grid.current) grid.current.scrollTop = scroll.current;
  }, [paired, mode, scroll]);

  function switchMode(next: PickerMode) {
    if (!paired) scroll.current = grid.current?.scrollTop ?? 0;
    setComparison([]);
    setMode(next);
  }

  function choose(image: ProjectImage) {
    if (mode !== 'compare') selection.toggle(image.id);
    else if (paired) onPick?.([image.id], !picks?.has(image.id));
    else {
      if (grid.current) scroll.current = grid.current.scrollTop;
      setComparison(candidates.includes(image.id)
        ? candidates.filter(id => id !== image.id)
        : [...candidates, image.id]);
    }
  }

  const targets = images.filter(image => selection.marked(image.id));
  const included = mode === 'batch' && targets.filter(image => picks?.has(image.id)).length;
  const kept = images.filter(image => picks?.has(image.id)).length;
  const canSwitch = !busy && !batch.confirming;
  return (
    <ResultDialog
      title={props.restore ? tx('휴지통에서 여러 컷 복원') : tx('이미지 선별기')}
      summary={tx('{0} {1} / {2}장', props.restore ? tx('복원 대상') : organizing ? tx('정리 대상') : tx('선별'), targets.length, images.length)}
      onKeyDown={selection.shortcut}
      opener={opener}
      locked={organizing && batch.busy || !!props.onAddPicks && busy}
      onClose={onClose}
    >
      {onPick && !props.restore && (
        <nav aria-label={tx('선별 방식')}>
          <button type="button" aria-pressed={mode === 'pick'} disabled={!canSwitch}
            onClick={() => switchMode('pick')}>{tx('여러 장 선별')}</button>
          <button type="button" aria-pressed={mode === 'compare'} disabled={!canSwitch || images.length < 2}
            onClick={() => switchMode('compare')}>
            {paired ? tx('다른 두 컷 고르기') : tx('두 컷 비교')}
          </button>
          {paired && <OriginalComparison sources={shown.map(props.original)}
            key={JSON.stringify([props.revision,candidates])} disabled={!canSwitch} />}
          {props.onApply && (
            <button type="button" data-testid="picker-organize" aria-pressed={organizing}
              disabled={!canSwitch || props.locked} onClick={() => switchMode('batch')}>{tx('여러 컷 정리')}</button>
          )}
          {selection.undoAll && (
            <button type="button" data-testid={organizing ? 'undo-batch-all' : 'undo-pick-all'} onClick={selection.undoAll}>
              {organizing ? tx('전체 선택 되돌리기') : tx('전체 선별 되돌리기')}
            </button>
          )}
          {props.onAddPicks && (
            <button type="button" data-testid="review-add-picks" disabled={busy || !kept || !!error}
              onClick={props.onAddPicks}>{tx('{0}장 선별에 추가', kept)}</button>
          )}
          {onZip && (
            <button type="button" className="picker-zip" data-testid="picker-zip" aria-haspopup="dialog"
              disabled={!canSwitch || !images.length || loadingPicks} onClick={event => onZip(event.currentTarget)}>
              {kept ? tx('ZIP 저장 · 선별 {0}장', kept) : tx('ZIP 저장')}
            </button>
          )}
        </nav>
      )}
      {organizing ? (
        <>
          {!props.restore && !batch.confirming && (
            <p className="batch-hint">{tx('클릭·드래그로 정리 대상 선택 · ✓ 선별한 컷')}{!!included && <strong>{tx(' 선별 {0}장 포함', included)}</strong>}
              <br />{tx('Ctrl+A 전체 선택 · Delete 현재 컷을 정리 대상에서 제외(파일 유지)')}</p>
          )}
          {batch.controls}
        </>
      ) : (
        <p>
          {props.onAddPicks && mode === 'pick'
            ? tx('기존 선별은 그대로 둡니다. 추가할 컷만 체크하고 선별에 추가를 누르세요.')
            : mode === 'compare' && !paired
            ? tx('비교할 컷 두 장을 고르세요 ({0}/2).', candidates.length)
            : paired
              ? tx('컷을 눌러 선별하고, 다시 눌러 해제하세요. 두 컷 모두 선별할 수 있습니다.')
              : <>{tx('드래그로 선별하거나 선별한 컷에서 시작해 해제하세요. 스크롤 후 Shift+클릭 또는 Shift+Enter로 범위를 이어갑니다.')}<br />{tx('Ctrl+A 표시된 컷 모두 선별 · Delete 현재 컷 선별만 해제(파일 유지) · Esc 드래그 취소 또는 닫기')}</>}
        </p>
      )}
      {mode === 'batch' && loadingPicks && <p role="status">{tx('선별 기록을 읽는 중…')}</p>}
      {error && !props.restore && (
        <p role="alert">
          {error}{mode === 'batch' && tx(' 선별 기록을 읽어야 미선별 컷 선택과 영구 삭제가 가능합니다.')}{' '}
          {onRetry && <button type="button" data-testid="picker-reload-picks" disabled={busy}
            onClick={onRetry}>{tx('선별 다시 읽기')}</button>}
        </p>
      )}
      <div
        ref={grid}
        key={paired ? 'pair' : 'grid'}
        className={paired ? 'image-picker-pair' : 'image-picker-grid'}
        data-mode={mode}
        {...(mode !== 'compare' && selection.grid)}
        onScroll={event => {
          if (!paired) scroll.current = event.currentTarget.scrollTop;
          if (mode !== 'compare') selection.grid.onScroll(event);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          if (!(e.target instanceof HTMLButtonElement)) return;
          const cards = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-image-id]:enabled'));
          const index = cards.indexOf(e.target);
          if (index < 0) return;
          e.preventDefault();
          cards[index + (e.key === 'ArrowRight' ? 1 : -1)]?.focus();
        }}
      >
        {shown.map(image => renderCard(
          image,
          mode === 'compare' && !paired ? candidates.includes(image.id) : selection.marked(image.id),
          () => choose(image),
          busy || batch.confirming || (!organizing && (!picks || !!error)),
          paired ? 'pick' : mode,
        ))}
      </div>
    </ResultDialog>
  );
}
