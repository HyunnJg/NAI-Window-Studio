import { useState } from 'react';
import { tx } from '../../interfaceLanguage';
import {
  applyCutRevision,
  type CutField,
  type CutTarget,
  type SuggestedCut,
} from '../../recipeAssistant';
import type { ModelId } from '../../workspaceCatalog';
import { tagNotes } from './VibeCutPreview';

export default function VibeRevision({
  target,
  proposal,
  title,
  impact,
  model,
  requireEmotion,
  disabled,
  action,
  onApply,
  onDiscard,
}: {
  target: CutTarget;
  proposal: SuggestedCut;
  title: string;
  impact: string;
  model: ModelId;
  requireEmotion: boolean;
  disabled: boolean;
  action: string;
  onApply: (cut: SuggestedCut) => void;
  onDiscard: () => void;
}) {
  const [edited, setEdited] = useState(() => applyCutRevision(target, proposal));
  const [skipped, setSkipped] = useState<CutField[]>([]);
  const accepted = applyCutRevision(target, edited, skipped);
  const changed = (['setting', 'emotion'] as const).filter(
    (field) => proposal[field] !== target[field],
  );
  const noChange = accepted.setting === target.setting && accepted.emotion === target.emotion;
  const missingEmotion = requireEmotion && !accepted.emotion.trim();
  const empty = !(accepted.setting.trim() || accepted.emotion.trim());
  return (
    <section className="vibe-revision" data-testid="vibe-revision">
      <strong>
        {tx('수정안')} · {title}
      </strong>
      <div className="vibe-impact">{impact}</div>
      {!changed.length && <p>{tx('허용한 항목에 변경이 없습니다.')}</p>}
      {changed.map((field) => {
        const label =
          target.id === 'scene-1'
            ? tx('씬 전체 프롬프트')
            : field === 'setting'
              ? tx('배경·구도')
              : tx('표정·동작');
        const active = !skipped.includes(field);
        const notes = active ? tagNotes(edited[field], model) : [];
        return (
          <div key={field} className="vibe-field">
            <label className="vibe-include">
              <input
                type="checkbox"
                data-testid={'vibe-include-' + field}
                checked={active}
                disabled={disabled}
                onChange={() =>
                  setSkipped(active ? [...skipped, field] : skipped.filter((item) => item !== field))
                }
              />
              {tx('{0} 적용', label)}
            </label>
            <div className="vibe-columns">
              <div>
                <small>{tx('수정 전')}</small>
                <div className="vibe-before">{target[field] || '—'}</div>
              </div>
              <label>
                <small>{tx('수정 후 · 직접 편집 가능')}</small>
                <textarea
                  rows={3}
                  aria-label={label}
                  data-testid={'vibe-after-' + field}
                  maxLength={4096}
                  value={edited[field]}
                  disabled={!active || disabled}
                  onChange={(e) => setEdited({ ...edited, [field]: e.target.value })}
                />
              </label>
            </div>
            {!!notes.length && <div className="prompt-weight-notes">{notes.join(' · ')}</div>}
          </div>
        );
      })}
      {missingEmotion && <p role="alert">{tx('예약할 컷의 문단을 입력하세요.')}</p>}
      <div className="nai-actions">
        <button type="button" onClick={onDiscard}>
          {tx('응답 버리기')}
        </button>
        <button
          type="button"
          data-testid="apply-vibe-revision"
          disabled={disabled || noChange || empty || missingEmotion}
          onClick={() => onApply(accepted)}
        >
          {action}
        </button>
      </div>
    </section>
  );
}
