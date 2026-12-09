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
      <summary>생성 정보 보기</summary>
      <div>
        <p data-testid="generated-seed">
          {result.origin === 'edited' &&
            `${resultLabel(result)} · ${editSourceLabel}`}
          {result.origin === 'v3-pick' &&
            `V3 선별 · ${result.sourceScene} · ${result.filename}`}
          {!result.origin &&
            `${MODELS[modelId(result.draft)]} · 시드 ${result.seed}`}
          {draft && draft.inpaintMask && ' · 부분 수정'}
          {draft &&
            draft.family === 'v5' &&
            draft.transparentBackground &&
            ' · 투명 배경 요청'}
        </p>
        {!result.origin && size && (
          <>
            <p>
              {size.width}×{size.height} · {result.draft.steps}스텝 · 가이던스{' '}
              {result.draft.guidance}
            </p>
            <p>
              {samplingLabel({ sampler: result.sampler, noiseSchedule: result.noiseSchedule,
                cfgRescale: result.draft.sampling?.cfgRescale ?? 0 })}
            </p>
            <dl>
              <dt>생성에 쓴 기본 프롬프트</dt>
              <dd>{result.draft.prompt || '(빈 값)'}</dd>
              <dt>부정 프롬프트</dt>
              <dd>{result.draft.negativePrompt || '(빈 값)'}</dd>
            </dl>
          </>
        )}
        <button
          type="button"
          disabled={locked}
          data-testid="result-use-metadata"
          onClick={onImport}
        >
          이미지에서 설정 가져오기
        </button>
      </div>
    </details>
  );
}
