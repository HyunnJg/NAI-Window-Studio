/* eslint react/require-default-props: off, jsx-a11y/label-has-associated-control: ["error", {"assert":"either"}], no-void: off */
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { MutableRefObject } from 'react';
import EmotionPicker from './EmotionPicker';
import { readRecipeShelf, recipesUsingPreset } from '../generation/savedRecipes';
import type { PresetUse } from '../generation/presetPresentation';
import type { WorkspaceDraft } from '../preview/workspaceDraft';
import { PROJECT_LIMITS } from '../../workspaceProject';
import type {
  LibraryClient,
  LibraryReply,
  LibrarySnapshot,
  PresetContent,
  PresetKind,
  PromptPreset,
  PresetApplication,
} from '../../promptLibrary';
import {
  applyPromptPreset,
  presetContent,
  presetFromDraft,
  LIBRARY_LIMITS,
} from '../../promptLibrary';

export type PresetLibraryLeave = (next: () => void) => void;

interface Props {
  leaveRef: MutableRefObject<PresetLibraryLeave | null>;
  client: LibraryClient;
  draft: WorkspaceDraft;
  kind: PresetKind;
  characterId?: string;
  locked: boolean;
  onApply: (
    draft: WorkspaceDraft,
    characterId: string | undefined,
    preset: PresetUse,
  ) => void;
  undo?: { name: string; run: () => void };
  initialId?: string;
  favorites?: string[];
  onFavorite?: (id: string) => void;
  onLibraryChange?: (snapshot: LibrarySnapshot) => void;
  onGuard: (blocked: boolean) => void;
}
const messages = {
  LIBRARY_INPUT: '이름과 입력·적용 항목을 확인해 주세요.',
  LIBRARY_LIMIT:
    '보관 한도(휴지통 포함 200개·전체 2MiB)와 텍스트 길이를 확인하세요. 공간이 필요하면 휴지통에서 불필요한 항목을 영구 삭제하세요.',
  LIBRARY_CONFLICT:
    '라이브러리가 변경됐습니다. 편집 내용을 확인한 뒤 새로고침하세요.',
  LIBRARY_CORRUPT:
    '라이브러리 파일을 읽지 못했습니다. 원본을 보존하고 덮어쓰지 않았습니다.',
  LIBRARY_VERSION: '이 앱보다 새로운 라이브러리입니다. 원본을 유지합니다.',
  LIBRARY_IO:
    '읽기·저장 결과를 확인하지 못했습니다. 새로고침 후 목록을 확인하세요.',
  LIBRARY_UNTRUSTED: '이 화면에서 라이브러리를 사용할 수 없습니다.',
};
export default function PromptLibrary({
  leaveRef,
  client,
  draft,
  kind,
  characterId,
  locked,
  onApply,
  undo,
  onGuard,
  initialId,
  favorites = [],
  onFavorite,
  onLibraryChange,
}: Props) {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot>();
  const [editor, setEditor] = useState<PresetContent>(() =>
    presetFromDraft(draft, kind, characterId),
  );
  const [editorId, setEditorId] = useState<string>();
  const [baseline, setBaseline] = useState(() => JSON.stringify(editor));
  const [filter, setFilter] = useState<PresetKind>(kind);
  const [query, setQuery] = useState('');
  const [trash, setTrash] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState<() => void>();
  const keepEditing = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirm) keepEditing.current?.focus();
  }, [confirm]);
  const [purgeConfirmed, setPurgeConfirmed] = useState(false);
  const [requestedOptions, setOptions] = useState<PresetApplication>({
    mode: 'replace',
    prompt: true,
    negative: true,
    presets: draft.family === 'v5',
    characterId,
  });
  // Undo can remove the selected card while the editor stays open.
  const options = useMemo(() => {
    const id = requestedOptions.characterId;
    return id && !draft.characters.some((c) => c.id === id)
      ? { ...requestedOptions, characterId: undefined }
      : requestedOptions;
  }, [draft.characters, requestedOptions]);
  const alive = useRef(true);
  const guard = useRef(onGuard);
  guard.current = onGuard;
  const epoch = useRef(0);
  const dirty = JSON.stringify(editor) !== baseline;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const selected = snapshot?.entries.find((p) => p.id === editorId);
  const usage = useMemo(() => {
    if (!editorId) return '';
    try {
      return recipesUsingPreset(readRecipeShelf(), editorId)
        .map(item => item.name + (item.deleted ? ' (휴지통)' : ' (사용 중)')).join(', ');
    } catch { return '사용 관계를 읽을 수 없습니다.'; }
  }, [editorId]);
  const blocked = locked || working || !!confirm;
  useEffect(() => {
    guard.current(working || dirty);
  }, [working, dirty]);
  const fail = useCallback(
    (error: unknown) =>
      setMessage(
        messages[
          (error as { code?: keyof typeof messages })?.code ?? 'LIBRARY_IO'
        ] ?? messages.LIBRARY_IO,
      ),
    [],
  );
  const invoke = useCallback(
    async (
      action: () => Promise<LibraryReply>,
      accept?: (value: LibrarySnapshot) => void,
    ) => {
      const generation = epoch.current;
      guard.current(true);
      setWorking(true);
      setMessage('');
      try {
        const reply = await action();
        if (!alive.current || generation !== epoch.current) return;
        if (!reply.ok) {
          fail(reply);
          return;
        }
        setSnapshot(reply.value);
        onLibraryChange?.(reply.value);
        accept?.(reply.value);
      } catch (error) {
        if (alive.current && generation === epoch.current) fail(error);
      } finally {
        if (alive.current && generation === epoch.current) {
          setWorking(false);
          guard.current(dirtyRef.current);
        }
      }
    },
    [fail, onLibraryChange],
  );
  useEffect(() => {
    alive.current = true;
    epoch.current += 1;
    void invoke(
      () => client.read(),
      (value) => {
        const entry = value.entries.find(
          (item) => item.id === initialId && !item.deleted,
        );
        if (entry) {
          const content = presetContent(entry);
          setEditor(content);
          setBaseline(JSON.stringify(content));
          setEditorId(entry.id);
          setFilter(entry.kind);
        }
      },
    );
    return () => {
      alive.current = false;
      epoch.current += 1;
      guard.current(false);
    };
  }, [client, invoke, initialId]);
  const beforeEmotion = useRef<PresetApplication>();
  const openEditor = (
    content: PresetContent,
    id?: string,
    source: 'browse' | 'emotion' | 'saved' = 'browse',
  ) => {
    const value = presetContent(content);
    if (source === 'emotion') {
      beforeEmotion.current ??= options;
      setOptions({
        ...options,
        mode: 'append',
        prompt: true,
        negative: false,
        presets: false,
      });
    } else if (source === 'browse' && beforeEmotion.current) {
      setOptions({
        ...beforeEmotion.current,
        characterId: options.characterId,
      });
      beforeEmotion.current = undefined;
    }
    setEditor(value);
    setBaseline(source === 'emotion' ? '' : JSON.stringify(value));
    setEditorId(id);
    setFilter(value.kind);
    setPurgeConfirmed(false);
    setMessage('');
  };
  const leave = useCallback(
    (action: () => void) => {
      if (working || confirm) return;
      if (dirty) setConfirm(() => action);
      else action();
    },
    [working, confirm, dirty],
  );
  useImperativeHandle(leaveRef, () => leave, [leave]);
  const matchesFilter = (
    entry: PromptPreset,
    targetKind: PresetKind,
    deleted: boolean,
  ) =>
    entry.kind === targetKind &&
    entry.deleted === deleted &&
    entry.name.toLowerCase().includes(query.trim().toLowerCase());
  const newestFirst = (snapshot?.entries ?? []).slice().reverse();
  const visibleEntries = newestFirst.filter((entry) =>
    matchesFilter(entry, filter, trash),
  );
  const browse = (nextKind: PresetKind, inTrash: boolean) =>
    leave(() => {
      setTrash(inTrash);
      const entry = newestFirst.find((item) =>
        matchesFilter(item, nextKind, inTrash),
      );
      if (entry) openEditor(entry, entry.id);
      else openEditor(presetFromDraft(draft, nextKind, options.characterId));
    });
  const loadEntry = (entry: PromptPreset) =>
    leave(() => openEditor(entry, entry.id));
  const hasName = !!editor.name.trim();
  // Only the transient copy needs a name for preset validation. Never save it.
  const application = useMemo(
    () => hasName ? editor : { ...editor, name: '편집본' },
    [editor, hasName],
  );
  const preview = useMemo(() => {
    if (trash || (!hasName && !dirty)) return undefined;
    try {
      return applyPromptPreset(draft, application, options, () => 'preview-character');
    } catch {
      return undefined;
    }
  }, [draft, application, options, dirty, hasName, trash]);
  const previewInput = editor.kind === 'main'
    ? preview
    : options.characterId
      ? preview?.characters.find(c => c.id === options.characterId)
      : preview?.characters.at(-1);
  const apply = () => {
    if (blocked || !preview) return;
    try {
      const value = applyPromptPreset(draft, application, options);
      const target = editor.kind === 'character'
        ? (options.characterId ?? value.characters.at(-1)?.id)
        : undefined;
      onApply(value, target, {
        name: hasName ? editor.name : '',
        kind: editor.kind,
        id: dirty ? undefined : editorId,
        characterId: target,
        mode: options.mode,
      });
      setMessage('');
    } catch (error) {
      fail(error);
    }
  };
  const appliedFields = [
    options.prompt && '프롬프트',
    options.negative && 'UC',
    editor.kind === 'main' && options.presets && '자동 추가',
  ].filter(Boolean).join(' · ');
  let applicationHint = '입력 내용과 적용 대상을 확인하세요.';
  if (!appliedFields) {
    applicationHint = '세부 설정에서 적용할 항목을 선택하세요.';
  } else if (
    editor.kind === 'character' && !options.characterId &&
    draft.characters.length >= PROJECT_LIMITS.characters
  ) {
    applicationHint = `캐릭터 카드는 최대 ${PROJECT_LIMITS.characters}개입니다. 기존 캐릭터를 선택해 적용하세요.`;
  } else if (editor.kind === 'main' && draft.family !== 'v5' && options.presets) {
    applicationHint = '이 모델은 자동 추가를 지원하지 않습니다. 세부 설정에서 품질·UC 적용을 해제하세요.';
  }
  const patch = (value: Partial<PresetContent>) => {
    guard.current(JSON.stringify({ ...editor, ...value }) !== baseline);
    setEditor((previous) => ({ ...previous, ...value }));
  };
  const save = () => {
    if (!snapshot) return;
    void invoke(
      () => client.save(snapshot.revision, editor, editorId),
      (value) => {
        const entry = editorId
          ? value.entries.find((p) => p.id === editorId)
          : value.entries.at(-1);
        if (entry) openEditor(entry, entry.id, 'saved');
        setMessage('');
      },
    );
  };
  const deleted = (value: boolean) => {
    if (!snapshot || !editorId) return;
    void invoke(
      () => client.setDeleted(snapshot.revision, editorId, value),
      (s) => {
        const entry = s.entries.find((p) => p.id === editorId);
        if (entry) {
          setTrash(entry.deleted);
          openEditor(entry, entry.id);
        }
      },
    );
  };
  let saveState = '새 프리셋';
  if (editorId) saveState = '✓ 저장됨';
  if (selected?.deleted) saveState = '휴지통';
  if (dirty) saveState = '● 편집 중';
  if (working) saveState = '처리 중';
  const emptyListMessage = trash
    ? '휴지통이 비어 있습니다.'
    : '저장된 프리셋이 없습니다.';
  return (
    <section aria-label="프롬프트 프리셋" data-testid="prompt-library">
      {confirm && (
        <section role="alert" className="library-confirm">
          저장하지 않은 프리셋 편집을 버릴까요? 현재 씬에 적용한 내용은 유지됩니다.
          <button
            type="button"
            ref={keepEditing}
            data-testid="library-keep-editing"
            onClick={() => setConfirm(undefined)}
          >
            계속 편집
          </button>
          <button
            type="button"
            data-testid="library-discard-edit"
            onClick={() => {
              const action = confirm;
              setConfirm(undefined);
              action();
            }}
          >
            버리고 계속
          </button>
        </section>
      )}
      {message && (
        <p role="status" data-testid="library-status">
          {message}
        </p>
      )}
      <div className="library-columns">
        <aside>
          <fieldset disabled={blocked}>
            <legend>저장된 프리셋</legend>
            <div className="library-kinds" role="group" aria-label="프리셋 종류">
              {(['main', 'character'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={filter === item}
                  data-testid={`library-kind-${item}`}
                  onClick={() => {
                    if (item !== filter) browse(item, trash);
                  }}
                >
                  {item === 'main' ? '메인' : '캐릭터'}{' '}
                  <span>{snapshot?.entries.filter(p => p.kind === item && p.deleted === trash).length ?? 0}</span>
                </button>
              ))}
            </div>
            <label>
              <span className="connected-sr-only">프리셋 검색</span>
              <input
                type="search"
                aria-label="프리셋 검색"
                placeholder="이름으로 검색"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <button
              type="button"
              data-testid="library-new"
              onClick={() =>
                leave(() => {
                  setTrash(false);
                  openEditor(
                    presetFromDraft(draft, filter, options.characterId),
                  );
                })
              }
            >
              현재 입력으로 새 프리셋
            </button>
            {!trash && (
              <EmotionPicker
                testId="preset-emotions"
                label={
                  filter === 'main'
                    ? '새 메인 프리셋으로 복사'
                    : '새 캐릭터 프리셋으로 복사'
                }
                onCopy={({ name, emotion }) =>
                  leave(() =>
                    openEditor(
                      {
                        kind: filter,
                        name,
                        prompt: emotion,
                        negativePrompt: '',
                        ...(filter === 'main'
                          ? { qualityTags: 'none', ucPreset: 'none' }
                          : {}),
                      },
                      undefined,
                      'emotion',
                    ),
                  )
                }
              />
            )}
            <div className="library-list-tools">
              <label>
                <input
                  type="checkbox"
                  checked={trash}
                  data-testid="library-trash"
                  onChange={(e) => browse(filter, e.target.checked)}
                />
                휴지통
              </label>
              <button
                type="button"
                onClick={() =>
                  leave(() => {
                    void invoke(
                      () => client.read(),
                      () => openEditor(presetFromDraft(draft, filter, options.characterId)),
                    );
                  })
                }
              >
                새로고침
              </button>
            </div>
          </fieldset>
          <ul className="library-list">
            {visibleEntries.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={blocked}
                  aria-pressed={p.id === editorId}
                  data-library-entry={p.id}
                  onClick={() => loadEntry(p)}
                >
                  {p.name}
                </button>
                {!trash && onFavorite && (
                  <button
                    type="button"
                    className="library-star"
                    aria-label={`${p.name} 즐겨찾기`}
                    aria-pressed={favorites.includes(p.id)}
                    title={
                      favorites.includes(p.id)
                        ? '즐겨찾기 해제'
                        : '바로 적용 목록 맨 위에 고정'
                    }
                    disabled={blocked}
                    onClick={() => onFavorite(p.id)}
                  >
                    {favorites.includes(p.id) ? '★' : '☆'}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {snapshot && !visibleEntries.length && (
            <p>{query.trim() ? '검색 결과가 없습니다.' : emptyListMessage}</p>
          )}
        </aside>
        {(!trash || selected?.deleted) && (
          <section className="library-editor">
            <div className="library-editor-heading">
              <h3>{trash ? selected?.name : editor.kind === 'main' ? '메인 프리셋' : '캐릭터 프리셋'}</h3>
              <span className="library-state" data-testid="library-save-state" role="status">
                {saveState}
              </span>
            </div>
            {usage && <p>사용하는 조합 · {usage}</p>}
            {selected?.deleted && (
              <fieldset disabled={blocked}>
                <legend>휴지통 항목</legend>
                <button
                  type="button"
                  data-testid="library-restore"
                  onClick={() => deleted(false)}
                >
                  복원
                </button>
                <label>
                  <input
                    type="checkbox"
                    checked={purgeConfirmed}
                    onChange={(e) => setPurgeConfirmed(e.target.checked)}
                  />
                  이 항목을 영구 삭제합니다.{usage && ' 연결된 조합은 촬영·백업 전에 프리셋을 다시 지정해야 합니다.'}
                </label>
                <button
                  type="button"
                  disabled={!purgeConfirmed}
                  onClick={() => {
                    if (snapshot && editorId)
                      void invoke(
                        () => client.remove(snapshot.revision, editorId),
                        () =>
                          openEditor(
                            presetFromDraft(draft, filter, options.characterId),
                          ),
                      );
                  }}
                >
                  영구 삭제
                </button>
              </fieldset>
            )}
            {!trash && (
              <fieldset className="library-form" disabled={blocked} aria-label="프리셋 편집과 적용">
                <label>
                  이름
                  <input
                    data-testid="library-name"
                    placeholder="저장할 때 사용할 이름"
                    maxLength={120}
                    value={editor.name}
                    onChange={(e) => patch({ name: e.target.value })}
                  />
                </label>
                <label>
                  프롬프트
                  <textarea
                    data-testid="library-prompt"
                    rows={5}
                    maxLength={LIBRARY_LIMITS.text}
                    value={editor.prompt}
                    onChange={(e) => patch({ prompt: e.target.value })}
                  />
                </label>
                <label>
                  UC (부정 프롬프트)
                  <textarea
                    data-testid="library-negative"
                    rows={3}
                    maxLength={LIBRARY_LIMITS.text}
                    value={editor.negativePrompt}
                    onChange={(e) => patch({ negativePrompt: e.target.value })}
                  />
                </label>
                <div className="library-apply-target">
                  {editor.kind === 'main' && <strong>현재 씬 · 메인 입력</strong>}
                  {editor.kind === 'character' && (
                    <label>
                      적용할 캐릭터
                      <select
                        value={options.characterId ?? ''}
                        data-testid="library-character-target"
                        onChange={(e) =>
                          setOptions((p) => ({
                            ...p,
                            characterId: e.target.value || undefined,
                          }))
                        }
                      >
                        <option value="">새 캐릭터로 추가</option>
                        {draft.characters.map((c, i) => (
                          <option key={c.id} value={c.id}>
                            캐릭터 {i + 1} ·{' '}
                            {c.prompt.slice(0, 24) || '작성 대기'}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    적용 방식
                    <select
                      data-testid="library-mode"
                      value={options.mode}
                      onChange={(e) =>
                        setOptions((p) => ({
                          ...p,
                          mode: e.target.value as PresetApplication['mode'],
                          presets: false,
                        }))
                      }
                    >
                      <option value="replace">교체</option>
                      <option value="append">덧붙이기 · 줄바꿈으로 연결</option>
                    </select>
                  </label>
                </div>
                <details className="library-options">
                  <summary>세부 설정 · {appliedFields || '적용 항목 없음'}</summary>
                  <div className="library-fields">
                    <label>
                      <input
                        type="checkbox"
                        checked={options.prompt}
                        onChange={(e) =>
                          setOptions((p) => ({ ...p, prompt: e.target.checked }))
                        }
                      />
                      프롬프트 적용
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={options.negative}
                        onChange={(e) =>
                          setOptions((p) => ({ ...p, negative: e.target.checked }))
                        }
                      />
                      UC 적용
                    </label>
                    {editor.kind === 'main' && (
                      <label>
                        <input
                          type="checkbox"
                          data-testid="library-apply-presets"
                          checked={options.presets}
                          onChange={(e) =>
                            setOptions((p) => ({ ...p, presets: e.target.checked }))
                          }
                        />
                        품질·UC 자동 추가 설정 적용
                      </label>
                    )}
                  </div>
                  {editor.kind === 'main' && (
                    <div className="library-preset-settings">
                      <label>
                        품질 자동 추가
                        <select
                          value={editor.qualityTags}
                          onChange={(e) =>
                            patch({
                              qualityTags: e.target
                                .value as WorkspaceDraft['qualityTags'],
                            })
                          }
                        >
                          <option value="none">없음</option>
                          <option value="light">Light</option>
                          <option value="standard">Standard</option>
                        </select>
                      </label>
                      <label>
                        UC 자동 추가
                        <select
                          value={editor.ucPreset}
                          onChange={(e) =>
                            patch({
                              ucPreset: e.target
                                .value as WorkspaceDraft['ucPreset'],
                            })
                          }
                        >
                          {['none', 'light', 'heavy', 'human', 'furry'].map(
                            (v) => (
                              <option key={v} value={v}>
                                {v}
                              </option>
                            ),
                          )}
                        </select>
                      </label>
                    </div>
                  )}
                  {editor.kind === 'main' && (
                    <p>
                      현재 씬의 자동 추가 · 품질 {draft.qualityTags ?? 'none'} / UC {draft.ucPreset ?? 'none'}
                      {!options.presets && ' · 적용할 때 현재 설정을 유지합니다.'}
                    </p>
                  )}
                </details>
                {previewInput && (
                  <details className="library-preview">
                    <summary>적용 결과 미리보기</summary>
                    <pre>{previewInput.prompt || '프롬프트 없음'}</pre>
                    <pre>UC · {previewInput.negativePrompt || '없음'}</pre>
                  </details>
                )}
                {!preview && (dirty || hasName) && (
                  <p role="status">{applicationHint}</p>
                )}
                {dirty && (
                  <p>
                    {!hasName && '저장하려면 이름을 입력하세요. '}
                    편집본을 적용해도 저장된 프리셋은 바뀌지 않습니다.
                  </p>
                )}
                <div className="library-editor-actions">
                  {editorId && (
                    <button
                      type="button"
                      className="library-delete"
                      data-testid="library-delete"
                      onClick={() => leave(() => deleted(true))}
                    >
                      휴지통으로
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!snapshot || !hasName || !dirty}
                    data-testid="library-save"
                    onClick={save}
                  >
                    프리셋 저장
                  </button>
                  <button
                    type="button"
                    className="library-apply"
                    data-testid="library-apply"
                    disabled={!preview}
                    onClick={apply}
                  >
                    {dirty ? '편집본을 현재 씬에 적용' : '현재 씬에 적용'}
                  </button>
                </div>
                {undo && (
                  <button type="button" className="library-undo" data-testid="library-undo" onClick={undo.run}>
                    ‘{undo.name}’ 적용 되돌리기
                  </button>
                )}
              </fieldset>
            )}
          </section>
        )}
      </div>
    </section>
  );
}
