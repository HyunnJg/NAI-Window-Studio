import { memo } from 'react';
import { tx } from '../../interfaceLanguage';
import {
  cutInput,
  providerLabels,
  type CutRequest,
  type Provider,
  type SuggestedCut,
} from '../../recipeAssistant';
import { inspectWeights, tagAt } from '../../promptInspection';
import type { ModelId } from '../../workspaceCatalog';

export function tagNotes(text: string, model: ModelId) {
  const { notes } = inspectWeights(text, model);
  const seen = new Set<string>();
  for (const part of text.split(/[,\n]/)) {
    const word = part.trim();
    const range = tagAt(word, word.length);
    if (!range || range.start !== 0 || range.end !== word.length) continue;
    const key = range.query.toLowerCase().replace(/_/g, ' ');
    if (seen.has(key)) {
      notes.push(tx('중복 태그 · {0}', word));
      break;
    }
    seen.add(key);
  }
  return notes;
}

export const CutText = memo(function CutText({ cut, model }: { cut: SuggestedCut; model: ModelId }) {
  return (
    <>
      {(['setting', 'emotion'] as const).map((field) => {
        if (!cut[field]) return null;
        const notes = tagNotes(cut[field], model);
        return (
          <div key={field} className="vibe-cut-text">
            <small>{field === 'setting' ? tx('배경·구도') : tx('표정·동작')}</small> {cut[field]}
            {!!notes.length && <div className="prompt-weight-notes">{notes.join(' · ')}</div>}
          </div>
        );
      })}
    </>
  );
});

export default function VibeCutPreview({ request }: { request: CutRequest & { provider: Provider } }) {
  const { sharedInstruction, instruction, target, style, characters } = cutInput(request);
  return (
    <details className="vibe-transfer" data-testid="vibe-transfer">
      <summary>
        {tx('전송 내용')} · {providerLabels[request.provider]} · {request.model}
      </summary>
      <dl>
        <dt>{tx('컷 요청문')}</dt>
        <dd>{instruction || '—'}</dd>
        <dt>{tx('공통 작업 지침')}</dt>
        <dd>{sharedInstruction || '—'}</dd>
        {target && (
          <>
            <dt>{tx('수정 대상')}</dt>
            <dd>
              {target.id} {target.name}
            </dd>
            {target.editable !== 'emotion' && (
              <>
                <dt>{target.id === 'scene-1' ? tx('씬 전체 프롬프트') : tx('배경·구도')}</dt>
                <dd>{target.setting || '—'}</dd>
              </>
            )}
            {target.editable !== 'setting' && (
              <>
                <dt>{tx('표정·동작')}</dt>
                <dd>{target.emotion || '—'}</dd>
              </>
            )}
          </>
        )}
        <dt>{tx('프리셋 이름')}</dt>
        <dd>{[style, ...characters].filter(Boolean).join(' · ') || '—'}</dd>
      </dl>
      <small>{tx('다른 컷, 이전 요청, UC, 프리셋 본문과 이미지는 자동으로 보내지 않습니다.')}</small>
    </details>
  );
}
