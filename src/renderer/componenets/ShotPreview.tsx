import { useEffect, useMemo, useRef, useState } from 'react';
import { tx } from '../../interfaceLanguage';
import { shotText, type previewShots } from '../generation/shotPreview';
import './ShotPreview.css';

export default function ShotPreview({
  plan,
  blocked,
  review,
  onClose,
}: {
  plan: ReturnType<typeof previewShots>;
  blocked: string;
  review: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const problem = plan.items.findIndex((row) => row.problem);
  const [index, setIndex] = useState(Math.max(0, problem));
  const item = plan.items[index];
  const detail = useMemo(() => shotText(item, true), [item]);
  const reason =
    problem >= 0
      ? tx('촬영 순서에서 입력 확인 표시가 있는 컷을 수정하세요.')
      : plan.limited
        ? tx('저장 공간과 씬·결과 수를 확인하세요.')
        : blocked;
  return (
    <dialog
      ref={dialog}
      className="shot-preview"
      aria-labelledby="shot-preview-title"
      data-testid="shot-preview"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <header>
        <h2 id="shot-preview-title">{tx('촬영 미리보기')}</h2>
        <button
          type="button"
          onClick={onClose}
          data-testid="close-shot-preview"
        >
          {tx('닫기')}
        </button>
      </header>
      <div className="shot-stats">
        <div>
          <strong>
            {tx(
              '{0}씬 × {1}회 · {2}장',
              plan.scenes,
              plan.repeats,
              plan.items.length,
            )}
          </strong>
          {tx('씬 저장·예약·전송 없음')}
        </div>
        <div>
          <strong>
            {problem >= 0
              ? tx('입력을 수정한 뒤 참조 추가분을 확인하세요.')
              : tx('참조 {0}장 · 추가 {1} Anlas', plan.references, plan.extra)}
          </strong>
          {tx('총비용은 생성 설정에 따라 달라집니다.')}
        </div>
        <div>
          <strong>
            {tx('남은 자리 {0}장 · {1} MiB 여유', plan.slots, plan.freeMiB)}
          </strong>
          {tx('저장된 프로젝트 기준 · 휴지통 포함')}
        </div>
      </div>
      {plan.limited && (
        <p role="alert">
          {tx('씬·결과 자리를 확인하세요. 새 생성에는 32 MiB가 필요합니다.')}
        </p>
      )}
      {plan.fixed && (
        <p>
          {tx(
            '고정 시드로 반복하는 씬은 조각·와일드카드도 매번 같은 선택을 사용합니다.',
          )}
        </p>
      )}
      {plan.random && (
        <p>
          {tx(
            '무작위 시드와 조각 전개는 예시입니다. 예약할 때 다시 정해집니다.',
          )}
        </p>
      )}
      <span className="shot-announcement" role="status">
        {index + 1}. {item.label}
      </span>
      <div className="shot-columns">
        <nav aria-label={tx('촬영 순서')}>
          {plan.items.map((row, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setIndex(i)}
              aria-pressed={i === index}
              data-shot-index={i}
            >
              <span>
                {i + 1}. {row.label}
              </span>
              <small>
                {row.problem
                  ? tx('입력 확인')
                  : row.candidate
                    ? tx('후보 {0} · 참조 {1}장', row.repeat, row.references)
                    : tx('{0}회차 · 참조 {1}장', row.repeat, row.references)}
              </small>
            </button>
          ))}
        </nav>
        <section key={index} data-testid="shot-input">
          <h3>
            {index + 1}. {item.label}
          </h3>
          {!detail.problem && (
            <small>
              {item.random
                ? tx('예시 시드 {0}', item.seed)
                : tx('시드 {0}', item.seed)}
            </small>
          )}
          {detail.problem && <p role="alert">{detail.problem}</p>}
          {detail.fields?.map((field) => (
            <div key={field.label} className="shot-field">
              <strong>{field.label}</strong>
              <p>{field.text || tx('프롬프트 없음')}</p>
              {field.source !== field.text && (
                <details>
                  <summary>{tx('원래 입력')}</summary>
                  <p>{field.source || tx('프롬프트 없음')}</p>
                </details>
              )}
            </div>
          ))}
          {!!detail.origins?.length && (
            <div className="shot-origins">
              <h3>{tx('조각 출처')}</h3>
              {detail.origins.map(({ field, path, value }, i) => (
                <div key={i}>
                  <small>
                    {field} · {path.map((key) => '<' + key + '>').join(' → ')}
                  </small>
                  <p>{value || tx('(빈 값)')}</p>
                </div>
              ))}
              {detail.truncated && (
                <small>{tx('처음 128개 출처만 표시합니다.')}</small>
              )}
            </div>
          )}
        </section>
      </div>
      <footer>
        <span>
          {reason ||
            (plan.added
              ? tx('예약 검토로 이동하면 새 씬 {0}개를 저장합니다.', plan.added)
              : tx('실행 전 예약 검토에서 실제 시드와 순서를 확인하세요.'))}
        </span>
        {!reason && (
          <button
            type="button"
            data-testid="shot-review"
            onClick={() => {
              onClose();
              review();
            }}
          >
            {tx('예약 검토로 이동')}
          </button>
        )}
      </footer>
    </dialog>
  );
}
