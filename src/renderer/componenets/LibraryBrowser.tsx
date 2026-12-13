import { tx } from '../../interfaceLanguage';
import { useEffect, useState } from 'react';
import QuickDelete from './QuickDelete';
import type {
  LibraryClient,
  LibrarySnapshot,
  PromptPreset,
} from '../../promptLibrary';
import type { SceneRecipe } from '../generation/sceneRecipe';
import {
  changeRecipeShelf,
  readRecipeShelf,
  recipesUsingPreset,
  type RecipeShelf,
  type ShelfAction,
} from '../generation/savedRecipes';

type Row =
  | { key: string; name: string; kind: '화풍' | '인물'; preset: PromptPreset }
  | {
      key: string;
      name: string;
      kind: '조합';
      recipe: SceneRecipe;
      index: number;
    };

export default function LibraryBrowser({
  client,
  onLibrary,
  onRecipes,
  onOpenPreset,
  onOpenRecipe,
  onBusy,
}: {
  client: LibraryClient;
  onLibrary: (value: LibrarySnapshot) => void;
  onRecipes: (items: SceneRecipe[]) => void;
  onOpenPreset: (item: PromptPreset) => void;
  onOpenRecipe: (items: SceneRecipe[], index: number) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [library, setLibrary] = useState<LibrarySnapshot>();
  const [shelf, setShelf] = useState<RecipeShelf>();
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('전체');
  const [trash, setTrash] = useState(false);
  const [focus, setFocus] = useState('');
  const [selection, setSelection] = useState<string[]>([]);
  const [bulk, setBulk] = useState(false);
  const [confirm, setConfirm] = useState<ShelfAction>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let current = true;
    setLibrary(undefined);
    setShelf(undefined);
    (async () => {
      const reply = await client.read();
      if (!current) return;
      if (!reply.ok) throw Error(tx('프리셋 목록을 읽지 못했습니다.'));
      const recipes = readRecipeShelf();
      setShelf(recipes);
      setLibrary(reply.value);
      onLibrary(reply.value);
    })().catch((error) => {
      if (current) setNotice(error.message);
    });
    return () => {
      current = false;
    };
  }, [client, onLibrary, reload]);
  const rows: Row[] = [
    ...(library?.entries ?? [])
      .filter((p) => p.deleted === trash)
      .map((p) => ({
        key: p.id,
        name: p.name,
        kind: p.kind === 'main' ? ('화풍' as const) : ('인물' as const),
        preset: p,
      })),
    ...(shelf?.[trash ? 'trash' : 'active'] ?? []).map((recipe, index) => ({
      key: 'recipe-' + index,
      name: recipe.name,
      kind: '조합' as const,
      recipe,
      index,
    })),
  ];
  const visible = rows.filter(
    (r) =>
      (filter === '전체' || r.kind === filter) &&
      r.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const detail = visible.find((r) => r.key === focus);
  const chosen = visible.filter((r) => selection.includes(r.key));
  const ready = !!shelf && !!library && !busy;
  const resetSelection = () => {
    setSelection([]);
    setConfirm(undefined);
  };
  function reveal(key: string, inTrash: boolean) {
    resetSelection();
    setQuery('');
    setFilter('전체');
    setTrash(inTrash);
    setFocus(key);
  }
  const related = (id: string) => (shelf ? recipesUsingPreset(shelf, id) : []);

  function deletionImpact(id: string) {
    const uses = related(id);
    const active = uses.filter(r => !r.deleted).map(r => r.name);
    const trashed = uses.filter(r => r.deleted).map(r => r.name);
    return [
      active.length && (tx('촬영·조합 백업 전에 프리셋을 다시 지정해야 합니다. 사용 중인 조합: ') + active.join(', ')),
      trashed.length && (tx('복원 후 프리셋을 다시 지정할 조합: ') + trashed.join(', ')),
    ].filter(Boolean).join(' ');
  }
  async function apply(action: ShelfAction, targets = chosen) {
    if (!ready || !targets.length) return;
    const recipeIndices = targets.flatMap((row) =>
      'index' in row ? [row.index] : [],
    );
    const ids = targets.flatMap((row) => ('preset' in row ? [row.key] : []));
    setBusy(true);
    onBusy(true);
    setNotice('');
    let recipeCount = 0;
    try {
      if (recipeIndices.length) {
        const next = changeRecipeShelf(shelf!, recipeIndices, action);
        setShelf(next);
        onRecipes(next.active);
        recipeCount = recipeIndices.length;
      }
      if (ids.length) {
        const reply =
          action === 'purge' || action === 'delete-active'
            ? await client.remove(library!.revision, ids, action === 'delete-active' ? 'active' : undefined)
            : await client.setDeleted(
                library!.revision,
                ids,
                action === 'trash',
              );
        if (!reply.ok)
          throw Error(
            tx('프리셋을 변경하지 못했습니다. 새 목록에서 대상을 확인하세요.'),
          );
        setLibrary(reply.value);
        onLibrary(reply.value);
      }
      resetSelection();
      setNotice(
        tx('{0}개 {1}', targets.length, action === 'restore' ? tx('복원했습니다.') : action !== 'trash' ? tx('영구 삭제했습니다.') : tx('휴지통으로 옮겼습니다.')),
      );
    } catch (error) {
      setNotice(
        (recipeCount ? tx('조합 {0}개 처리 완료. ', recipeCount) : '') +
          (error instanceof Error ? error.message : tx('처리하지 못했습니다.')),
      );
      setSelection(bulk ? ids : []);
      setConfirm(undefined);
      setReload((n) => n + 1);
    } finally {
      setFocus('');
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <section className="library-browser" aria-label={tx('라이브러리 탐색')}>
      <fieldset
        className="library-browser-filters"
        disabled={busy || !!confirm}
      >
        <input
          type="search"
          aria-label={tx('라이브러리 이름 검색')}
          placeholder={tx('이름 검색')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            resetSelection();
          }}
        />
        <select
          aria-label={tx('자료 종류')}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            resetSelection();
          }}
        >
          {(['전체', '화풍', '인물', '조합'] as const).map((k) => (
            <option key={k} value={k}>{tx(k)}</option>
          ))}
        </select>
        <button
          type="button"
          aria-pressed={trash}
          onClick={() => {
            setTrash(!trash);
            setFocus('');
            resetSelection();
          }}
        >{tx('휴지통')}</button>
        <button
          type="button"
          aria-pressed={bulk}
          onClick={() => {
            setBulk(!bulk);
            resetSelection();
          }}
        >{tx('여러 항목 정리')}</button>
        <button
          type="button"
          onClick={() => {
            setNotice('');
            resetSelection();
            setFocus('');
            setReload((n) => n + 1);
          }}
        >{tx('새로고침')}</button>
      </fieldset>
      {notice && <p role="status">{notice}</p>}
      <div className="library-browser-columns">
        <section aria-label={tx('자료 목록')}>
          {ready && !visible.length && (
            <p>
              {query
                ? tx('검색 결과가 없습니다.')
                : trash
                  ? tx('휴지통이 비었습니다.')
                  : tx('저장한 자료가 없습니다.')}
            </p>
          )}
          {visible.map((row) => (
            <div className="library-browser-row" key={row.key}>
              {bulk && (
                <input
                  type="checkbox"
                  aria-label={tx('{0} {1} 정리 대상', tx(row.kind), row.name)}
                  disabled={!ready || !!confirm}
                  checked={selection.includes(row.key)}
                  onChange={(e) =>
                    setSelection(
                      e.target.checked
                        ? [...selection, row.key]
                        : selection.filter((k) => k !== row.key),
                    )
                  }
                />
              )}
              <button
                type="button"
                aria-pressed={focus === row.key}
                disabled={!ready || !!confirm}
                onClick={() => setFocus(row.key)}
              >
                <small>{tx(row.kind)}</small> {row.name}
              </button>
              {!bulk && <QuickDelete key={trash + ':' + row.key + ':' + row.name}
                name={tx(row.kind) + ' ' + row.name} disabled={!ready}
                warning={'preset' in row ? () => deletionImpact(row.key) : undefined}
                onDelete={() => void apply(trash ? 'purge' : 'delete-active', [row])} />}
            </div>
          ))}
        </section>
        <section aria-label={tx('선택한 자료')}>
          {detail && !confirm && (
            <>
              <h3>{detail.name}</h3>
              {'preset' in detail ? (
                <>
                  {!trash && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onOpenPreset(detail.preset)}
                    >{tx('현재 씬에 적용…')}</button>
                  )}
                  <h4>{tx('사용하는 조합')}</h4>
                  {related(detail.key).length === 0 && (
                    <p>{tx('사용하는 조합이 없습니다.')}</p>
                  )}
                  {related(detail.key).map((r) => (
                    <button
                      type="button"
                      key={r.deleted + ':' + r.index}
                      disabled={busy}
                      onClick={() => reveal('recipe-' + r.index, r.deleted)}
                    >
                      {r.name}
                      {r.deleted && tx(' · 휴지통')}
                    </button>
                  ))}
                </>
              ) : (
                <>
                  {!trash && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onOpenRecipe(shelf!.active, detail.index)}
                    >{tx('조합 열기')}</button>
                  )}
                  <h4>{tx('사용하는 프리셋')}</h4>
                  {![detail.recipe.styleId, ...detail.recipe.characterIds].some(
                    Boolean,
                  ) && <p>{tx('현재 씬 입력을 사용합니다.')}</p>}
                  {[detail.recipe.styleId, ...detail.recipe.characterIds]
                    .filter(Boolean)
                    .map((id) => {
                      const p = library?.entries.find((item) => item.id === id);
                      return p ? (
                        <button
                          type="button"
                          key={id}
                          disabled={busy}
                          onClick={() => reveal(id, p.deleted)}
                        >
                          {p.name}
                          {p.deleted && tx(' · 휴지통')}
                        </button>
                      ) : (
                        <p key={id}>{tx('찾을 수 없는 프리셋 · {0}', id.slice(0, 8))}</p>
                      );
                    })}
                </>
              )}
            </>
          )}
          {bulk && !confirm && (
            <div>
              <button
                type="button"
                disabled={!ready || !chosen.length}
                onClick={() =>
                  trash ? void apply('restore') : setConfirm('trash')
                }
              >{tx('{0}개 ', chosen.length)}{trash ? tx('복원') : tx('휴지통으로…')}
              </button>
              <button
                type="button"
                disabled={!ready || !chosen.length}
                onClick={() => setConfirm(trash ? 'purge' : 'delete-active')}
              >{tx('{0}개 영구 삭제…', chosen.length)}</button>
            </div>
          )}
          {confirm && (
            <section aria-label={tx('자료 정리 확인')}>
              <h3>{tx('{0}개', chosen.length)}{' '}
                {confirm === 'trash' ? tx('휴지통 이동') : tx('영구 삭제')}
              </h3>
              {confirm !== 'trash' && (
                <p>{tx('영구 삭제한 자료는 복원할 수 없습니다.')}</p>
              )}
              <ul>
                {chosen.map((row) => (
                  <li key={row.key}>
                    {tx(row.kind)} · {row.name}
                    {'preset' in row && confirm !== 'trash' && <p>{deletionImpact(row.key)}</p>}
                    {'preset' in row && confirm === 'trash' &&
                      related(row.key).length > 0 &&
                      tx(' — 사용하는 조합: {0}', related(row.key)
                        .map((r) => r.name)
                        .join(', '))}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirm(undefined)}
              >{tx('취소')}</button>
              <button
                type="button"
                disabled={!ready}
                onClick={() => apply(confirm)}
              >
                {confirm === 'trash' ? tx('이동 확인') : tx('영구 삭제 확인')}
              </button>
            </section>
          )}
        </section>
      </div>
    </section>
  );
}
