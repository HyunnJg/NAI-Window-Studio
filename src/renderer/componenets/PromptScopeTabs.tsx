import { tx } from '../../interfaceLanguage';
import type { ModelId } from '../../workspaceCatalog';

export type PromptTab = 'prompt' | 'negative';

interface Props {
  scope: string;
  active: PromptTab;
  onChange: (tab: PromptTab) => void;
  promptId: string;
  negativeId: string;
  hasNegative: boolean;
  model: ModelId;
}

export default function PromptScopeTabs({
  scope,
  active,
  onChange,
  promptId,
  negativeId,
  hasNegative,
  model,
}: Props) {
  return (
    <div
      className="connected-prompt-tabs"
      role="group"
      aria-label={tx('{0} 입력 선택', scope)}
    >
      <button
        type="button"
        aria-controls={promptId}
        aria-pressed={active === 'prompt'}
        onClick={() => onChange('prompt')}
      >{tx('프롬프트')}</button>
      <button
        type="button"
        aria-controls={negativeId}
        aria-pressed={active === 'negative'}
        onClick={() => onChange('negative')}
      >{tx('UC (부정)')}{hasNegative && tx(' · 입력됨')}
        {model === 'nai-diffusion-5-full-medium' && tx(' · 저장만')}
      </button>
    </div>
  );
}
