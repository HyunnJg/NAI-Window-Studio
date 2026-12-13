import { tx } from '../../interfaceLanguage';
import type { WorkspaceDraft } from '../preview/workspaceDraft';
import {
  DEFAULT_SAMPLING,
  effectiveSampling,
  isDefaultSampling,
  isSchedule,
  SAMPLERS,
  NOISE_SCHEDULES,
  samplingLimits,
  samplingLabel,
  supportsSchedule,
  type Sampling,
} from '../../workspaceSampling';

export default function SamplingControls({
  draft,
  patch,
}: {
  draft: WorkspaceDraft;
  patch: (value: Partial<WorkspaceDraft>) => void;
}) {
  const current = effectiveSampling(draft);
  const limits = samplingLimits(draft);
  const saved = draft.sampling;
  const showSaved =
    saved &&
    (saved.sampler !== current.sampler ||
      saved.noiseSchedule !== current.noiseSchedule ||
      saved.cfgRescale !== current.cfgRescale);
  function update(change: Partial<Sampling>) {
    const sampling = { ...(draft.sampling ?? DEFAULT_SAMPLING), ...change };
    patch({ sampling: isDefaultSampling(sampling) ? undefined : sampling });
  }
  return (
    <details
      className="connected-extra-settings"
      data-testid="sampling-settings"
    >
      <summary>{tx('고급 생성 설정')}</summary>
      <div className="connected-settings-fields">
        <label htmlFor="live-sampler">{tx('샘플러')}</label>
        <select
          id="live-sampler"
          disabled={limits.fixedSampler}
          value={current.sampler}
          onChange={(e) =>
            update({ sampler: e.target.value as Sampling['sampler'] })
          }
        >
          {Object.entries(SAMPLERS)
            .filter(([id]) => !limits.fixedSampler || id === current.sampler)
            .map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
        <label htmlFor="live-noise-schedule">{tx('노이즈 스케줄')}</label>
        <select
          id="live-noise-schedule"
          disabled={limits.fixedSchedule}
          value={current.noiseSchedule}
          onChange={(e) =>
            update({
              noiseSchedule: e.target.value as Sampling['noiseSchedule'],
            })
          }
        >
          {Object.entries(NOISE_SCHEDULES)
            .filter(([id]) => isSchedule(id) && supportsSchedule(draft, id))
            .map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
        <label htmlFor="live-cfg-rescale">
          CFG Rescale · {current.cfgRescale}
        </label>
        <input
          type="range"
          id="live-cfg-rescale"
          min="0"
          max="1"
          step="0.01"
          disabled={limits.fixedRescale}
          value={current.cfgRescale}
          onChange={(e) => update({ cfgRescale: e.target.valueAsNumber })}
        />
        {showSaved ? (
          <small data-testid="sampling-override">{tx('현재 모델로 생성 · {0}', samplingLabel(current))}<br />{tx('씬에 저장된 선택 · {0}', samplingLabel(saved))}</small>
        ) : (
          limits.fixedSchedule && (
            <small>
              {limits.fixedSampler
                ? tx('Medium에서는 Euler Ancestral · Karras · CFG Rescale 0으로 생성합니다.')
                : tx('V5의 노이즈 스케줄은 Karras로 고정됩니다.')}
            </small>
          )
        )}
      </div>
    </details>
  );
}
