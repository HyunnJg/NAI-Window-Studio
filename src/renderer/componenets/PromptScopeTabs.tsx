export type PromptTab = 'prompt' | 'negative';

interface Props {
  scope: string;
  active: PromptTab;
  onChange: (tab: PromptTab) => void;
  promptId: string;
  negativeId: string;
  hasNegative: boolean;
}

export default function PromptScopeTabs({
  scope,
  active,
  onChange,
  promptId,
  negativeId,
  hasNegative,
}: Props) {
  return (
    <div
      className="connected-prompt-tabs"
      role="group"
      aria-label={`${scope} 입력 선택`}
    >
      <button
        type="button"
        aria-controls={promptId}
        aria-pressed={active === 'prompt'}
        onClick={() => onChange('prompt')}
      >
        프롬프트
      </button>
      <button
        type="button"
        aria-controls={negativeId}
        aria-pressed={active === 'negative'}
        onClick={() => onChange('negative')}
      >
        UC (부정){hasNegative && ' · 입력됨'}
      </button>
    </div>
  );
}
