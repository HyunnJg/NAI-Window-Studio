import { tx } from '../../interfaceLanguage';
import { draftSize, modelId, MODELS } from '../../workspaceCatalog';
import { samplingLabel } from '../../workspaceSampling';
import { resultLabel, type ProjectImage } from '../../workspaceProject';

export default function ResultGenerationInfo({
  result,
  editSourceLabel,
  locked,
  onImport,
}: {
  result: ProjectImage;
  editSourceLabel: string;
  locked: boolean;
  onImport: () => void;
}) {
  const draft = !result.origin && result.draft;
  const size = draft && draftSize(draft);
  return (
    <details
      className="result-generation-info"
      data-testid="result-generation-info"
    >
      <summary>{tx('생성 정보 보기')}</summary>
      <div>
        <p data-testid="generated-seed">
          {result.origin === 'edited' &&
            `${resultLabel(result)} · ${editSourceLabel}`}
          {result.origin === 'v3-pick' &&
            tx('V3 선별 · {0} · {1}', result.sourceScene, result.filename)}
          {!result.origin &&
            tx('{0} · 시드 {1}', MODELS[modelId(result.draft)], result.seed)}
          {draft && draft.inpaintMask && tx(' · 부분 수정')}
          {draft &&
            draft.family === 'v5' &&
            draft.transparentBackground &&
            tx(' · 투명 배경 요청')}
        </p>
        {!result.origin && size && (
          <>
            <p>{tx('{0}×{1} · {2}스텝 · 가이던스', size.width, size.height, result.draft.steps)}{' '}
              {result.draft.guidance}
            </p>
            <p>
              {samplingLabel({ sampler: result.sampler, noiseSchedule: result.noiseSchedule,
                cfgRescale: result.draft.sampling?.cfgRescale ?? 0 })}
            </p>
            <dl>
              <dt>{tx('생성에 쓴 기본 프롬프트')}</dt>
              <dd>{result.draft.prompt || tx('(빈 값)')}</dd>
              <dt>{tx('부정 프롬프트')}</dt>
              <dd>{result.draft.negativePrompt || tx('(빈 값)')}</dd>
            </dl>
          </>
        )}
        <button
          type="button"
          disabled={locked}
          data-testid="result-use-metadata"
          onClick={onImport}
        >{tx('이미지에서 설정 가져오기')}</button>
      </div>
    </details>
  );
}
