import type { ReactNode } from 'react';
import { emotionCuts } from '../../workspaceEmotionCuts';

type Emotion = (typeof emotionCuts)[number];
type Props = {
  testId: string;
  label: string;
} & (
  | { onCopy: (cut: Emotion) => void }
  | ({
      selected: string[];
      onSelect: (ids: string[]) => void;
    } & (
      | { renderActions: (cuts: Emotion[]) => ReactNode }
      | {
          onAdd: (cuts: Emotion[]) => void;
          action: string;
          blockedReason?: string;
        }
    ))
);

export default function EmotionPicker({ testId, label, ...mode }: Props) {
  const single = 'onCopy' in mode;
  // Always follow the shared asset order, even after deselecting and rechecking.
  const selected = single
    ? []
    : emotionCuts.filter((cut) => mode.selected.includes(cut.assetId));
  return (
    <details className="emotion-picker" data-testid={testId}>
      <summary>
        {`기본 감정 ${emotionCuts.length}종`}
        {'renderActions' in mode && ' · 추가 연출'}
      </summary>
      <fieldset>
        <legend>{label}</legend>
        {!single && (
          <label htmlFor={`${testId}-all`}>
            <input
              id={`${testId}-all`}
              type="checkbox"
              checked={selected.length === emotionCuts.length}
              onChange={(e) =>
                mode.onSelect(
                  e.target.checked ? emotionCuts.map((cut) => cut.assetId) : [],
                )
              }
            />
            전체 선택
          </label>
        )}
        <div className="emotion-options">
          {emotionCuts.map((cut) => {
            const caption = (
              <span>
                {cut.name} <small>{cut.emotion}</small>
              </span>
            );
            return single ? (
              <button
                key={cut.assetId}
                type="button"
                data-copy-emotion={cut.assetId}
                onClick={() => mode.onCopy(cut)}
              >
                {caption}
              </button>
            ) : (
              <label key={cut.assetId} htmlFor={`${testId}-${cut.assetId}`}>
                <input
                  id={`${testId}-${cut.assetId}`}
                  type="checkbox"
                  value={cut.assetId}
                  checked={mode.selected.includes(cut.assetId)}
                  onChange={(e) =>
                    mode.onSelect(
                      e.target.checked
                        ? [...mode.selected, cut.assetId]
                        : mode.selected.filter((id) => id !== cut.assetId),
                    )
                  }
                />
                {caption}
              </label>
            );
          })}
        </div>
        {'renderActions' in mode && mode.renderActions(selected)}
        {'onAdd' in mode && (
          <>
            {selected.length > 0 && mode.blockedReason && (
              <small>{mode.blockedReason}</small>
            )}
            <button
              type="button"
              disabled={!selected.length || !!mode.blockedReason}
              onClick={() => mode.onAdd(selected)}
            >
              선택한 감정 {selected.length}개 {mode.action}
            </button>
          </>
        )}
      </fieldset>
    </details>
  );
}
