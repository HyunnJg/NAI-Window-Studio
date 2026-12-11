import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent, UIEvent } from 'react';

type Stroke = {
  pointerId: number;
  picked: boolean;
  ids: Set<string>;
  x: number;
  y: number;
};

function cardId(target: EventTarget | null) {
  return target instanceof Element
    ? target.closest<HTMLButtonElement>('button[data-image-id]:enabled')?.dataset.imageId
    : undefined;
}

export function usePickerSelection(
  order: string[],
  picks: Set<string>,
  enabled: boolean,
  onPick: (ids: string[], picked: boolean) => void,
  mode: string,
) {
  const anchor = useRef<string>();
  const focusAfterSave = useRef<HTMLButtonElement>();
  const stroke = useRef<Stroke>();
  const [preview, setPreview] = useState<Stroke>();
  const [added, setAdded] = useState<string[]>([]);
  const scope = JSON.stringify([mode, order]);
  const canUndoAll = added.length > 0 && order.every(id => picks.has(id));

  // Cleanup toolbar actions replace the temporary targets outside commit().
  useEffect(() => {
    if (mode === 'batch' && added.length && !canUndoAll) setAdded([]);
  }, [mode, added, canUndoAll]);

  function cancel() {
    stroke.current = undefined;
    setPreview(undefined);
  }

  useEffect(() => {
    anchor.current = undefined;
    setAdded([]);
    cancel();
  }, [scope]);
  useEffect(() => {
    if (!enabled) cancel();
    else {
      // Saving temporarily disables the cards, so Chromium drops keyboard focus.
      const card = focusAfterSave.current;
      focusAfterSave.current = undefined;
      if (card?.isConnected && (document.activeElement === document.body ||
          document.activeElement === card.closest('dialog'))) {
        card.focus({ preventScroll: true });
      }
    }
  }, [enabled, picks]);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, []);

  function commit(ids: string[], picked: boolean, selectAll = false) {
    const changed = ids.filter(id => picks.has(id) !== picked);
    if (!enabled || !changed.length) return;
    setAdded(selectAll ? changed : []);
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLButtonElement &&
        document.activeElement.dataset.imageId) focusAfterSave.current = document.activeElement;
    onPick(changed, picked);
  }

  function toggle(id: string) {
    if (!enabled) return;
    anchor.current = id;
    commit([id], !picks.has(id));
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!enabled || event.pointerType !== 'mouse' || event.button !== 0 || event.shiftKey) return;
    const id = cardId(event.target);
    if (!id) return;
    // Capture on the grid so the trailing native click cannot toggle a card again.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return;
      throw error;
    }
    stroke.current = {
      pointerId: event.pointerId, picked: !picks.has(id), ids: new Set([id]),
      x: event.clientX, y: event.clientY,
    };
    setPreview(stroke.current);
  }

  function extend(event: PointerEvent<HTMLDivElement> | UIEvent<HTMLDivElement>) {
    const active = stroke.current;
    if (!active || ('pointerId' in event && active.pointerId !== event.pointerId)) return;
    const x = 'clientX' in event ? event.clientX : active.x;
    const y = 'clientY' in event ? event.clientY : active.y;
    const dx = x - active.x, dy = y - active.y;
    // A fast sweep can skip entire cards between two delivered mouse events.
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 32));
    let ids = active.ids;
    for (let i = 1; i <= steps; i += 1) {
      const hit = document.elementFromPoint(active.x + dx * i / steps, active.y + dy * i / steps);
      if (!event.currentTarget.contains(hit)) continue;
      const id = cardId(hit);
      if (id && !ids.has(id)) {
        if (ids === active.ids) ids = new Set(active.ids);
        ids.add(id);
      }
    }
    stroke.current = { ...active, ids, x, y };
    if (ids.size !== active.ids.size) setPreview(stroke.current);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    extend(event);
    const active = stroke.current;
    if (!active || active.pointerId !== event.pointerId) return;
    cancel();
    const ids = order.filter(id => active.ids.has(id));
    const end = cardId(document.elementFromPoint(event.clientX, event.clientY));
    anchor.current = end && active.ids.has(end) ? end : Array.from(active.ids).at(-1);
    commit(ids, active.picked);
  }

  function range(event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDialogElement>) {
    if (!enabled || !event.shiftKey || !anchor.current) return;
    const id = cardId(event.target);
    if (!id) return;
    const startIndex = order.indexOf(anchor.current), endIndex = order.indexOf(id);
    if (startIndex < 0 || endIndex < 0) return;
    event.preventDefault();
    event.stopPropagation();
    commit(order.slice(Math.min(startIndex, endIndex), Math.max(startIndex, endIndex) + 1),
      picks.has(anchor.current));
  }

  function shortcut(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && (stroke.current || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      return;
    }
    if (!enabled || stroke.current || event.altKey) return;
    if (event.shiftKey) {
      if (!event.ctrlKey && !event.metaKey && (event.key === 'Enter' || event.key === ' ')) range(event);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyA' || event.key.toLowerCase() === 'a')) {
      event.preventDefault();
      anchor.current = undefined;
      commit(order, true, true);
    } else if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey) {
      const id = cardId(event.target);
      if (!id) return;
      event.preventDefault();
      anchor.current = id;
      commit([id], false);
    }
  }

  return {
    toggle, shortcut,
    undoAll: enabled && !preview && canUndoAll
      ? () => commit(added, false)
      : undefined,
    marked: (id: string) => preview?.ids.has(id) ? preview.picked : picks.has(id),
    grid: {
      onPointerDown: start, onPointerMove: extend, onPointerUp: finish,
      onScroll: extend,
      onPointerCancel: cancel, onLostPointerCapture: cancel, onClickCapture: range,
      onDragStart: (event: MouseEvent<HTMLDivElement>) => event.preventDefault(),
    },
  };
}
