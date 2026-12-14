import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isProvider, type Provider } from '../recipeAssistant';
import { googleProvider } from '../vibeOptions';
import { metrics, safeModel, validRates, type Rates, type Usage, type Task, type MonthRow } from '../vibeProfiles';

const tokens = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;

// Input includes cached reads. Anthropic reports those separately, and Google lists thinking separately.
export function readUsage(provider: Provider, reply: any, rates?: Rates): Usage {
  const google = googleProvider(provider);
  const model = google ? reply?.modelVersion : reply?.model;
  const data = google ? reply?.usageMetadata : reply?.usage;
  const result: Usage = safeModel(model, provider) ? { model } : {};
  if (!data) return result;
  if (google) {
    result.input = tokens(data.promptTokenCount);
    result.cached = tokens(data.cachedContentTokenCount);
    const answer = tokens(data.candidatesTokenCount);
    if (answer !== undefined) result.output = tokens(answer + (tokens(data.thoughtsTokenCount) ?? 0));
  } else if (provider === 'anthropic') {
    result.cached = tokens(data.cache_read_input_tokens);
    const fresh = tokens(data.input_tokens);
    if (fresh !== undefined)
      result.input = tokens(fresh + (result.cached ?? 0) + (tokens(data.cache_creation_input_tokens) ?? 0));
    result.output = tokens(data.output_tokens);
  } else if (provider === 'compatible' && data.input_tokens !== undefined) {
    result.input = tokens(data.input_tokens);
    result.cached = tokens(data.input_tokens_details?.cached_tokens);
    result.output = tokens(data.output_tokens);
  } else {
    result.input = tokens(data.prompt_tokens);
    result.cached = tokens(data.prompt_tokens_details?.cached_tokens);
    result.output = tokens(data.completion_tokens);
    if (provider === 'openrouter' && Number.isFinite(data.cost) && data.cost >= 0)
      result.reported = data.cost;
  }
  if (result.reported === undefined && validRates(rates) &&
      result.input !== undefined && result.output !== undefined)
    result.estimated = (result.input * rates.input + result.output * rates.output) / 1e6;
  return result;
}

export type RecordCall = (provider: Provider, model: string, task: Task, usage: Usage) => void;

function empty(month: string, provider: Provider, model: string, task: Task): MonthRow {
  const zero = () => ({ sum: 0, count: 0 });
  return { month, provider, model, task, calls: 0,
    input: zero(), output: zero(), cached: zero(), estimated: zero(), reported: zero() };
}

function restore(raw: MonthRow): MonthRow {
  const { month, provider, model, task, calls } = raw;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !isProvider(provider) ||
      !safeModel(model, provider) || !['probe','draft','review','revision'].includes(task) ||
      !tokens(calls)) throw Error();
  const row = empty(month, provider, model, task);
  row.calls = calls;
  for (const key of metrics) {
    const { sum, count } = raw[key];
    if (!Number.isFinite(sum) || sum < 0 || tokens(count) === undefined || count > calls) throw Error();
    row[key] = { sum, count };
  }
  return row;
}

// Only rollups survive a restart. Never store responses, options, keys, timestamps or project data.
export function usageBook(file: string, now = () => new Date()) {
  let rows: MonthRow[] = [];
  let readable = true;
  let saved = true;
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error();
    rows = JSON.parse(readFileSync(file, 'utf8')).map(restore);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') readable = saved = false;
  }
  const record: RecordCall = (provider, requested, task, usage) => {
    const date = now();
    const month = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
    const model = usage.model ?? (safeModel(requested, provider) ? requested : 'unknown');
    let row = rows.find(r => r.month === month && r.provider === provider && r.task === task && r.model === model);
    if (!row) {
      row = empty(month, provider, model, task);
      rows.unshift(row);
    }
    row.calls++;
    for (const key of metrics) {
      const n = usage[key];
      if (n !== undefined && Number.isFinite(n) && n >= 0) {
        row[key].count++;
        row[key].sum += n;
      }
    }
    if (!readable) return;
    try {
      const tmp = file + '.' + randomUUID();
      const json = JSON.stringify(rows);
      if (Buffer.byteLength(json) > 8 * 1024 * 1024) throw Error();
      writeFileSync(tmp, json, { mode: 0o600, flag: 'wx' });
      try { renameSync(tmp, file); }
      catch (error) {
        try { unlinkSync(tmp); } catch { /* Keep the original failure. */ }
        throw error;
      }
      saved = true;
    } catch { saved = false; }
  };
  return { record, summary: () => ({ rows, saved }) };
}
