import { tx } from '../../interfaceLanguage';
import { useEffect, useRef } from 'react';

export default function WorkspaceSplitter({
  side,
}: {
  side: 'left' | 'right';
}) {
  const handle = useRef<HTMLButtonElement>(null);
  const start = useRef<{ x: number; width: number }>();
  const property =
    side === 'left' ? '--user-editor-width' : '--user-sidebar-width';
  const key = `sdstudio.panel-width.${side}`;
  const workspace = () =>
    handle.current?.closest<HTMLElement>('.connected-workspace');
  const width = () =>
    workspace()
      ?.querySelector(
        side === 'left' ? '.connected-input' : '.connected-sidebar',
      )
      ?.getBoundingClientRect().width ?? 0;
  const adjust = (requested: number) => {
    const root = workspace();
    if (!root) return;
    const value = Math.round(
      Math.max(
        side === 'left' ? 240 : 220,
        Math.min(
          root.clientWidth *
            (side === 'right' ? 0.32 : window.innerWidth <= 1100 ? 0.45 : 0.4),
          requested,
        ),
      ),
    );
    root.style.setProperty(property, `${value}px`);
  };
  const finish = () => {
    start.current = undefined;
    const value = workspace()?.style.getPropertyValue(property);
    if (value)
      try {
        localStorage.setItem(key, value);
      } catch {
        /* Layout still works in memory. */
      }
  };
  useEffect(() => {
    try {
      const value = localStorage.getItem(key);
      if (value && /^\d{1,4}px$/.test(value))
        workspace()?.style.setProperty(property, value);
    } catch {
      /* Use the default layout. */
    }
  }, [key, property]);
  const sign = side === 'left' ? 1 : -1;
  return (
    <button
      ref={handle}
      type="button"
      className={`workspace-splitter ${side}`}
      aria-label={
        side === 'left' ? tx('입력 패널 너비 조절') : tx('자동화 패널 너비 조절')
      }
      title={tx('끌거나 방향키로 너비 조절 · 두 번 클릭하면 기본 너비')}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        start.current = { x: event.clientX, width: width() };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (
          start.current &&
          event.currentTarget.hasPointerCapture(event.pointerId)
        )
          adjust(
            start.current.width + sign * (event.clientX - start.current.x),
          );
      }}
      onLostPointerCapture={finish}
      onDoubleClick={() => {
        workspace()?.style.removeProperty(property);
        try {
          localStorage.removeItem(key);
        } catch {
          /* The default applies in memory. */
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        adjust(width() + sign * (event.key === 'ArrowRight' ? 16 : -16));
        finish();
      }}
    />
  );
}
