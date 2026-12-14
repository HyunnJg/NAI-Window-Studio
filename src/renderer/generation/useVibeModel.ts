import { useEffect, useRef, useState } from 'react';
import { tx } from '../../interfaceLanguage';
import { defaultModels, isProvider, type Provider } from '../../recipeAssistant';
import { parseExtraBody, serviceTiers } from '../../vibeOptions';
import { imageModels } from '../../vibeReview';
import { profileOf, readProfiles, safeModel, validRates, type Profile, type Purpose } from '../../vibeProfiles';

const listKey = (purpose: Purpose) => 'vibe.profiles.v1.' + purpose;
const event = (purpose: Purpose) => 'vibe-model-changed-' + purpose;

function settings(purpose: Purpose, provider: Provider, model: string): Profile {
  const scope = (purpose === 'review' ? 'vibe.reviewOptions.' : 'vibe.options.') + provider + '.' + model;
  const tier = localStorage.getItem(scope + '.tier') ?? '';
  const rates = localStorage.getItem(scope + '.rates');
  const draft = { name: '', provider, model, tier: serviceTiers(provider, model).includes(tier) ? tier : '',
    extraBody: localStorage.getItem(scope + '.body') ?? '' };
  if (rates) {
    try {
      const checked = profileOf({ ...draft, name: 'default', rates: JSON.parse(rates) });
      if (checked) return { ...checked, name: '' };
    } catch { /* Ignore invalid optional prices. */ }
  }
  return draft;
}

function legacy(purpose: Purpose, selected?: Provider) {
  if (purpose === 'review') {
    const [p, m] = (localStorage.getItem('vibe.reviewProfile') ?? '').split('|');
    const provider = selected ?? (isProvider(p) ? p : 'gemini');
    return settings(purpose, provider, p === provider && safeModel(m, provider) ? m : imageModels[provider][0]);
  }
  const p = selected ?? localStorage.getItem('vibe.provider');
  const provider = isProvider(p) ? p : 'gemini';
  return settings(purpose, provider, localStorage.getItem('vibe.model.' + provider) ?? defaultModels[provider]);
}

function load(purpose: Purpose) {
  const key = listKey(purpose);
  const list = readProfiles(localStorage.getItem(key));
  const active = localStorage.getItem(key + '.active');
  return { list, profile: list.find(x => x.name === active) ?? legacy(purpose) };
}

export default function useVibeModel(purpose: Purpose = 'draft') {
  const [{ list, profile }, setState] = useState(() => load(purpose));
  const [error, setError] = useState('');
  const { provider, model, name } = profile;
  const [prices, setPrices] = useState<string[]>([]);
  const rates = prices.length
    ? prices.every(v => v.trim()) ? { input: Number(prices[0]), output: Number(prices[1]) } : undefined
    : profile.rates;
  const nextProfile = { ...profile, rates };
  const key = listKey(purpose);
  let optionError = '';
  try { parseExtraBody(provider, profile.extraBody); }
  catch (e) { optionError = (e as Error).message; }
  const priceError = prices.some(Boolean) && !validRates(rates);
  const editor = useRef(Symbol());
  if (!optionError && priceError) optionError = tx('입력과 출력 단가를 모두 확인하세요.');
  useEffect(() => {
    const sync = (e: Event) => {
      // Echo autosaves only to other editors. Keep partially typed decimals here.
      if (e instanceof CustomEvent && e.detail === editor.current) return;
      setState(load(purpose)); setPrices([]); setError('');
    };
    window.addEventListener(event(purpose), sync);
    return () => window.removeEventListener(event(purpose), sync);
  }, [purpose]);
  function persist(write: () => void, source?: symbol) {
    try {
      write();
      setError('');
      window.dispatchEvent(new CustomEvent(event(purpose), { detail: source }));
    }
    catch { setError(tx('프로필을 저장하지 못했습니다.')); }
  }
  function edit(value: Profile) {
    setState({ list, profile: value });
    // Named profiles change only on an explicit save. Preserve the original per-model defaults.
    if (value.name || !profileOf({ ...value, name: 'default' })) return;
    persist(() => {
      const p = value.provider;
      const id = value.model;
      if (purpose === 'review') localStorage.setItem('vibe.reviewProfile', p + '|' + id);
      else {
        localStorage.setItem('vibe.provider', p);
        localStorage.setItem('vibe.model.' + p, id);
      }
      const scope = (purpose === 'review' ? 'vibe.reviewOptions.' : 'vibe.options.') + p + '.' + id;
      localStorage.setItem(scope + '.tier', value.tier);
      localStorage.setItem(scope + '.body', value.extraBody);
      if (value.rates) localStorage.setItem(scope + '.rates', JSON.stringify(value.rates));
      else localStorage.removeItem(scope + '.rates');
    }, editor.current);
  }
  const select = (id: string) => localStorage.setItem(key + '.active', id);
  return {
    purpose, name, provider, model, options: nextProfile, optionError, error, list,
    priceFields: prices.length ? prices : [String(rates?.input ?? ''), String(rates?.output ?? '')],
    changePrices(values: string[]) {
      setPrices(values);
      if (values.every(v => v.trim())) edit({ ...profile, rates: { input: Number(values[0]), output: Number(values[1]) } });
      else if (values.every(v => !v.trim())) edit({ ...profile, rates: undefined });
    },
    changeOptions(tier: string, extraBody: string) { edit({ ...profile, tier, extraBody }); },
    changeProvider(p: Provider) {
      setPrices([]);
      edit({ ...legacy(purpose, p), name });
    },
    changeModel(id: string) {
      setPrices([]);
      edit({ ...settings(purpose, provider, id), name });
    },
    activate(id: string) { persist(() => select(id)); },
    save(id: string) {
      const checked = profileOf({ ...nextProfile, name: id });
      if (!checked || optionError || (checked.name !== name && list.some(p => p.name === checked.name))) return;
      persist(() => {
        localStorage.setItem(key, JSON.stringify([...list.filter(p => p.name !== checked.name), checked]));
        select(checked.name);
      });
    },
    remove() {
      persist(() => {
        localStorage.setItem(key, JSON.stringify(list.filter(p => p.name !== name)));
        select('');
      });
    },
  };
}
