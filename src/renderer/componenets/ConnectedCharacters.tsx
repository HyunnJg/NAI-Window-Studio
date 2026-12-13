import { tx } from '../../interfaceLanguage';
import type { ReactNode } from 'react';
/* eslint react/require-default-props: off, jsx-a11y/label-has-associated-control: ["error", { "assert": "either" }] */
import { useState } from 'react';
import type {
  WorkspaceDraft,
  WorkspaceCharacter,
} from '../preview/workspaceDraft';
import { moveWorkspaceCharacter } from '../preview/workspaceDraft';
import PromptField from './PromptField';
import PromptScopeTabs, { type PromptTab } from './PromptScopeTabs';
import { characterLimit, modelId, type ModelId } from '../../workspaceCatalog';
import { PROJECT_LIMITS } from '../../workspaceProject';
import { hasActiveCharacterPrompt } from '../../workspaceCharacterInput';

interface Props {
  draft: WorkspaceDraft;
  onChange: (patch: Partial<WorkspaceDraft>) => void;
  onPreset?: (id?: string) => void;
  quickPreset?: (id: string) => ReactNode;
  presetLabels?: Record<string, string>;
  presetCount?: number;
}

function CharacterPromptFields({
  character,
  scope,
  model,
  update,
}: {
  character: WorkspaceCharacter;
  scope: string;
  model: ModelId;
  update: (id: string, patch: Partial<WorkspaceCharacter>) => void;
}) {
  const [tab, setTab] = useState<PromptTab>('prompt');
  const promptId = `live-character-${character.id}-prompt`;
  const negativeId = `live-character-${character.id}-negative`;
  return (
    <>
      <PromptScopeTabs
        model={model}
        scope={scope}
        active={tab}
        onChange={setTab}
        promptId={promptId}
        negativeId={negativeId}
        hasNegative={!!character.negativePrompt.trim()}
      />
      <PromptField
        model={model}
        id={promptId}
        aria-label={tx('{0} 프롬프트', scope)}
        rows={3}
        value={character.prompt}
        hidden={tab !== 'prompt'}
        data-character-prompt={character.id}
        onChange={(e) => update(character.id, { prompt: e.target.value })}
      />
      <PromptField
        model={model}
        id={negativeId}
        aria-label={tx('{0} UC (부정 프롬프트)', scope)}
        rows={3}
        value={character.negativePrompt}
        hidden={tab !== 'negative'}
        data-character-negative={character.id}
        onChange={(e) =>
          update(character.id, { negativePrompt: e.target.value })
        }
      />
    </>
  );
}

export default function ConnectedCharacters({
  draft,
  onChange,
  onPreset,
  quickPreset,
  presetLabels = {},
  presetCount = 0,
}: Props) {
  const [removed, setRemoved] = useState<{
    character: WorkspaceCharacter;
    index: number;
  }>();
  const { characters } = draft;
  const active = characters.filter(hasActiveCharacterPrompt).length;
  const waiting = characters.filter(
    (c) => c.enabled && !hasActiveCharacterPrompt(c),
  ).length;
  const limit = characterLimit(draft);
  const supported = limit > 0;
  const update = (id: string, patch: Partial<WorkspaceCharacter>) =>
    onChange({
      characters: characters.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  return (
    <section
      className="connected-characters"
      aria-label={tx('캐릭터 프롬프트')}
      data-testid="live-characters"
    >
      <h3>{tx('캐릭터 프롬프트')}{' '}
        <small className={active > limit ? 'connected-character-overflow' : ''}>{tx('생성 {0}/{1}', active, limit)}{waiting > 0 && tx(' · 작성 대기 {0}', waiting)}
        </small>
      </h3>
      {onPreset && (
        <button type="button" onClick={() => onPreset()}>{tx('캐릭터 프리셋 {0}', presetCount)}</button>
      )}
      {active > limit && (
        <p
          role="alert"
          className="connected-character-overflow"
          data-testid="character-limit-warning"
        >{tx('생성 대상이 {0}명을 넘었습니다. 일부 캐릭터를 꺼 주세요. 입력은 보관됩니다.', limit)}</p>
      )}
      <p>{tx('씬 전체에는 인원수·배경·화풍을, 각 캐릭터 카드에는 그 인물의 특징을 적으세요. 배치는 위에서 아래로 적힌 순서를 참고합니다. 빈 카드는 보관하고 생성에는 사용하지 않습니다.')}</p>

      {!supported && (
        <div role="status">
          <p>{tx('현재 모델은 캐릭터 입력을 사용할 수 없습니다. 모델을 바꾸거나 조건을 꺼 주세요. 입력은 보존됩니다.')}</p>
          {characters.some((c) => c.enabled) && (
            <button
              type="button"
              data-testid="disable-live-characters"
              onClick={() =>
                onChange({
                  characters: characters.map((c) => ({ ...c, enabled: false })),
                })
              }
            >{tx('캐릭터 조건 끄기')}</button>
          )}
        </div>
      )}
      {supported && active > 0 && draft.placement === 'manual' && (
        <div role="status">
          <p>{tx('수동 위치 초안이 남아 있습니다. 이번 생성은 자동 배치로 전환해주세요.')}</p>
          <button
            type="button"
            onClick={() => onChange({ placement: 'auto' })}
            data-testid="live-auto-placement"
          >{tx('자동 배치로 전환')}</button>
        </div>
      )}
      <fieldset disabled={!supported}>
        {characters.map((c, index) => {
          const scope = [tx('캐릭터 {0}', index + 1), presetLabels[c.id]]
            .filter(Boolean)
            .join(' · ');
          return (
            <article
              key={c.id}
              className="connected-character"
              data-character-id={c.id}
              aria-label={scope}
            >
              <header>
                <label>
                  <input
                    type="checkbox"
                    checked={c.enabled}
                    data-character-enabled={c.id}
                    disabled={
                      !c.enabled && !!c.prompt.trim() && active >= limit
                    }
                    onChange={(e) =>
                      update(c.id, { enabled: e.target.checked })
                    }
                  />
                  {scope}
                </label>
                <div className="connected-character-actions">
                  <button
                    type="button"
                    aria-label={tx('캐릭터 {0} 위로', index + 1)}
                    disabled={index === 0}
                    data-character-up={c.id}
                    onClick={() =>
                      onChange({
                        characters: moveWorkspaceCharacter(
                          characters,
                          c.id,
                          -1,
                        ),
                      })
                    }
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={tx('캐릭터 {0} 아래로', index + 1)}
                    disabled={index === characters.length - 1}
                    data-character-down={c.id}
                    onClick={() =>
                      onChange({
                        characters: moveWorkspaceCharacter(characters, c.id, 1),
                      })
                    }
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label={tx('캐릭터 {0} 삭제', index + 1)}
                    data-character-delete={c.id}
                    onClick={() => {
                      setRemoved({ character: structuredClone(c), index });
                      onChange({
                        characters: characters.filter(
                          (item) => item.id !== c.id,
                        ),
                      });
                    }}
                  >{tx('삭제')}</button>
                </div>
              </header>
              {quickPreset?.(c.id)}
              {onPreset && (
                <button
                  type="button"
                  data-character-preset={c.id}
                  onClick={() => onPreset(c.id)}
                >
                  {presetLabels[c.id] ? tx('프리셋 변경') : tx('프리셋 선택')}
                </button>
              )}
              <CharacterPromptFields
                character={c}
                scope={scope}
                model={modelId(draft)}
                update={update}
              />
              {c.enabled && !hasActiveCharacterPrompt(c) && (
                <span
                  className="connected-character-muted"
                  data-character-waiting={c.id}
                >{tx('작성 대기 · 캐릭터 프롬프트를 입력하면 생성에 포함합니다.')}{c.negativePrompt.trim() &&
                    tx(' 부정 입력도 보관만 하고 아직 전송하지 않습니다.')}
                </span>
              )}
              {!c.enabled && (
                <span className="connected-character-muted">{tx('비활성 · 입력은 보관하고 생성에는 사용하지 않습니다.')}</span>
              )}
            </article>
          );
        })}
        <button
          type="button"
          data-testid="add-live-character"
          disabled={
            active >= limit || characters.length >= PROJECT_LIMITS.characters
          }
          onClick={() =>
            onChange({
              characters: [
                ...characters,
                {
                  id: crypto.randomUUID(),
                  enabled: true,
                  prompt: '',
                  negativePrompt: '',
                  cell: { row: 2, column: 2 },
                },
              ],
            })
          }
        >{tx('+ 캐릭터 추가')}</button>
        {removed && (
          <button
            type="button"
            data-testid="undo-live-character"
            disabled={
              characters.length >= PROJECT_LIMITS.characters ||
              characters.some((c) => c.id === removed.character.id) ||
              (hasActiveCharacterPrompt(removed.character) && active >= limit)
            }
            onClick={() => {
              const next = [...characters];
              next.splice(removed.index, 0, removed.character);
              onChange({ characters: next });
              setRemoved(undefined);
            }}
          >{tx('마지막 캐릭터 삭제 취소')}</button>
        )}
      </fieldset>
    </section>
  );
}
