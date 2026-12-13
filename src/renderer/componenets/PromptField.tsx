import { tx, interfaceLanguage } from '../../interfaceLanguage';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type TextareaHTMLAttributes,
} from 'react';
import { tagAt, inspectWeights, openRangeNote } from '../../promptInspection';
import type { ModelId } from '../../workspaceCatalog';

type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  model: ModelId;
  value: string;
};

export default function PromptField({
  model,
  onChange,
  value,
  ...attrs
}: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const highlights = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const token = useRef(0);
  const [words, setWords] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const [caret, setCaret] = useState<number>();
  const [typing, setTyping] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>();
  function trackCaret(el: HTMLTextAreaElement) {
    setCaret(
      document.activeElement === el && el.selectionStart === el.selectionEnd
        ? el.selectionStart
        : undefined,
    );
  }
  useEffect(() => {
    const el = input.current;
    if (!el || attrs.hidden) {
      setCaret(undefined);
      setTyping(false);
      return;
    }
    // Chromium fires selectionchange on the textarea even for setSelectionRange.
    const update = () => trackCaret(el);
    el.addEventListener('selectionchange', update);
    return () => {
      clearTimeout(idleTimer.current);
      el.removeEventListener('selectionchange', update);
    };
  }, [attrs.hidden]);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  function close() {
    token.current++;
    clearTimeout(timer.current);
    setWords([]);
  }
  useEffect(
    () => () => {
      token.current++;
      clearTimeout(timer.current);
    },
    [],
  );
  function suggest(el: HTMLTextAreaElement) {
    close();
    if (composing.current || el.selectionStart !== el.selectionEnd) return;
    const range = tagAt(el.value, el.selectionStart);
    if (!range) return;
    const serial = token.current;
    timer.current = setTimeout(async () => {
      try {
        const tags = await window.electron.ipcRenderer.invoke(
          'search-tags',
          range.query,
        );
        if (
          serial !== token.current ||
          !Array.isArray(tags) ||
          document.activeElement !== el
        )
          return;
        const candidates = tags.map((t) =>
          t.redirect?.trim() && t.redirect.trim() !== 'null'
            ? t.redirect.trim()
            : t.word,
        );
        setWords(
          Array.from(
            new Set<string>(candidates.filter((w) => typeof w === 'string')),
          ).slice(0, 8),
        );
        setActive(0);
      } catch {
        /* Direct input is available without the tag database. */
      }
    }, 120);
  }
  function insert(word: string) {
    const el = input.current;
    if (!el || composing.current || el.selectionStart !== el.selectionEnd)
      return;
    const range = tagAt(el.value, el.selectionStart);
    if (!range) return;
    el.focus();
    el.setSelectionRange(range.start, range.end);
    // Chromium records insertText in the textarea's native undo history.
    document.execCommand('insertText', false, word);
    close();
  }
  const language = interfaceLanguage();
  const audit = useMemo(
    () => (attrs.hidden ? undefined : inspectWeights(value, model)),
    [value, model, attrs.hidden, language],
  );
  // Include the insertion point immediately before a closing delimiter.
  const weight =
    caret === undefined
      ? undefined
      : audit?.spans.find(
          (span) =>
            span.weight !== 1 &&
            span.start <= caret &&
            caret <= span.start + span.text.length,
        )?.weight;
  const notes = audit?.notes.filter((note) => !typing || note !== tx(openRangeNote));
  const notesId = notes?.length ? `${attrs.id}-weight-notes` : undefined;
  const weightId = weight !== undefined ? `${attrs.id}-weight` : undefined;
  function alignHighlights() {
    if (input.current && highlights.current) {
      highlights.current.scrollTop = input.current.scrollTop;
      highlights.current.scrollLeft = input.current.scrollLeft;
    }
  }
  useLayoutEffect(alignHighlights, [audit]);
  return (
    <>
      <div className="prompt-field-input" hidden={attrs.hidden}>
        <textarea
          {...attrs}
          ref={input}
          value={value}
          aria-autocomplete="list"
          aria-describedby={
            [attrs['aria-describedby'], weightId, notesId].filter(Boolean).join(' ') || undefined
          }
          aria-controls={words.length ? attrs.id + '-tags' : undefined}
          aria-activedescendant={
            words.length ? attrs.id + '-tag-' + active : undefined
          }
          onChange={(event) => {
            onChange?.(event);
            trackCaret(event.currentTarget);
            if (document.activeElement === event.currentTarget) {
              clearTimeout(idleTimer.current);
              setTyping(true);
              idleTimer.current = setTimeout(() => setTyping(false), 400);
            }
            suggest(event.currentTarget);
          }}
          onFocus={(event) => trackCaret(event.currentTarget)}
          onBlur={() => {
            clearTimeout(idleTimer.current);
            setTyping(false);
            setCaret(undefined);
            close();
          }}
          onScroll={alignHighlights}
          onClick={close}
          onCompositionStart={() => {
            composing.current = true;
            close();
          }}
          onCompositionEnd={(event) => {
            composing.current = false;
            suggest(event.currentTarget);
          }}
          onKeyDown={(event) => {
            if (composing.current || event.nativeEvent.isComposing) return;
            if (
              words.length &&
              ['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)
            ) {
              if (event.key === 'Enter') {
                const el = event.currentTarget;
                const range = tagAt(el.value, el.selectionStart);
                if (
                  event.shiftKey ||
                  (range &&
                    el.value.slice(range.start, range.end) === words[active])
                ) {
                  close();
                  return;
                }
              }
              event.preventDefault();
              if (event.key === 'Enter') insert(words[active]);
              else if (event.key === 'Escape') close();
              else
                setActive(
                  (active +
                    (event.key === 'ArrowDown' ? 1 : words.length - 1)) %
                    words.length,
                );
            } else if (
              [
                'ArrowLeft',
                'ArrowRight',
                'Home',
                'End',
                'PageUp',
                'PageDown',
              ].includes(event.key)
            )
              close();
          }}
        />
        {audit?.spans.some((s) => s.weight !== 1 || s.unmatched) && (
          <div
            ref={highlights}
            className="prompt-inline-weights"
            aria-hidden="true"
          >
            {audit.spans.map((s) => {
              if (s.unmatched)
                return (
                  <span key={s.start} className="prompt-unmatched">
                    {s.text}
                  </span>
                );
              if (s.weight === 1) return s.text;
              const tint =
                s.weight > 1 ? 'var(--pw-accent)' : 'var(--pw-muted)';
              const intensity = Math.min(36, 14 + Math.abs(s.weight - 1) * 90);
              return (
                <span
                  key={s.start}
                  data-weight={s.weight}
                  style={{
                    backgroundColor: `color-mix(in srgb, ${tint} ${intensity}%, transparent)`,
                  }}
                >
                  {s.text}
                </span>
              );
            })}
            {value.endsWith('\n') && '\u200b'}
          </div>
        )}
        {weight !== undefined && (
          <small id={weightId} className="prompt-caret-weight">{tx('현재 가중치 ×{0}', weight)}</small>
        )}
      </div>
      {!attrs.hidden && words.length > 0 && (
        <div role="listbox" aria-label={tx('영문 태그 후보')} id={attrs.id + '-tags'}>
          {words.map((word, i) => (
            <button
              type="button"
              role="option"
              key={word}
              id={attrs.id + '-tag-' + i}
              aria-selected={active === i}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(word)}
            >
              {word}
            </button>
          ))}
        </div>
      )}
      {notesId && notes && (
        <div id={notesId} className="prompt-weight-notes" role="status">
          {notes.map((note) => (
            <div key={note}>{note}</div>
          ))}
        </div>
      )}
    </>
  );
}
