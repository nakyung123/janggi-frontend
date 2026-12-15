// 코치 대국의 판 옆 칸 - 내 수의 등급 한 덩어리, 큰 실수에서 멈춘 칸, 재지 못한 칸, 끝난 판 요약
//
//   두는 중   마지막으로 매긴 내 수: 표기 · 등급(등급 색) / 한마디 / AI의 수 · 그 뒤
//   멈춤      큰 실수입니다 / 그 뒤 / [다시 두기] [최선수 보기] [그대로 두기]
//   못 잼     수를 보지 못했습니다 / [다시 보기]
//   끝        이겼습니다·졌습니다 / 끝난 사연 / 등급별 개수 · 힌트 본 횟수 / [새 판] [처음 화면으로]
//
// 한 수의 설명은 복기 카드(games/ReviewPanel 의 MoveComment)와 같은 짜임·클래스(review.css)를 쓴다 -
// 같은 수를 복기에서 다시 볼 때 같은 모양으로 읽히게. 승률 줄은 두지 않는다. 두는 중에는 등급이 이미 그 말을 한다.
//
// 이 칸은 엔진을 모른다. 상태는 App 이 쥔 훅(hooks/useCoach)이 준다.

import type { CoachBoard } from "../../hooks/useCoach";
import { splitMove } from "../../janggi/notation";
import type { MoveGrade, ReviewedMove } from "../../janggi/review";
import { GRADE_LABEL } from "../../janggi/review";

/** 판 요약의 줄 순서. 고친 큰 실수는 따로 센다. */
const TALLY: { key: MoveGrade | "fixed"; label: string }[] = [
  { key: "best", label: GRADE_LABEL.best },
  { key: "good", label: GRADE_LABEL.good },
  { key: "inaccuracy", label: GRADE_LABEL.inaccuracy },
  { key: "blunder", label: GRADE_LABEL.blunder },
  { key: "fixed", label: "고친 큰 실수" },
];

/** 한 수의 설명. showBest 가 거짓이면 AI의 수를 감춘다 - 다시 두는 중에 답을 알려 주지 않는다. */
function MoveCard({ r, showBest }: { r: ReviewedMove; showBest: boolean }) {
  const { verdict, best, bestDoes, after } = r.note;
  return (
    <div className={"review-move g-" + r.grade}>
      <div className="review-move-head">
        <b className={"review-move-notation " + r.mover}>{r.playedNotation}</b>
        <span className="review-grade">{GRADE_LABEL[r.grade]}</span>
      </div>
      {verdict && <p className="review-verdict">{verdict}</p>}
      {((showBest && best) || after) && (
        <dl className="review-facts">
          {showBest && best && (
            <>
              <dt>AI의 수</dt>
              <dd>
                <b className={r.mover}>{best}</b>
                {bestDoes && ` · ${bestDoes}`}
              </dd>
            </>
          )}
          {after && (
            <>
              <dt>그 뒤</dt>
              <dd>{after}</dd>
            </>
          )}
        </dl>
      )}
    </div>
  );
}

export function CoachPanel({ coach: c, onNew, onClose }: { coach: CoachBoard; onNew: () => void; onClose: () => void }) {
  const r = c.review;

  if (c.phase === "paused" && r) {
    return (
      <div className="coach-panel" role="status">
        <p className="coach-head g-blunder">큰 실수입니다.</p>
        <p>
          {r.playedNotation}
          {r.note.after ? ` - ${r.note.after}` : ""}
        </p>
        <div className="coach-actions">
          <button type="button" className="primary" onClick={c.retry}>
            다시 두기
          </button>
          <button type="button" onClick={c.revealBest}>
            최선수 보기
          </button>
          <button type="button" onClick={c.keep}>
            그대로 두기
          </button>
        </div>
      </div>
    );
  }

  if (c.phase === "failed") {
    return (
      <div className="coach-panel" role="status">
        <p className="coach-head">수를 보지 못했습니다.</p>
        <div className="coach-actions">
          <button type="button" className="primary" onClick={c.remeasure}>
            다시 보기
          </button>
        </div>
      </div>
    );
  }

  if (c.phase === "over" && c.result) {
    const head =
      c.result.winner === null ? "비겼습니다." : c.result.winner === c.mySide ? "이겼습니다." : "졌습니다.";
    return (
      <div className="coach-panel" role="status">
        <p className="coach-head">{head}</p>
        <p>{c.result.reason}</p>
        {r && <MoveCard r={r} showBest />}
        <ul className="coach-tally" aria-label="이번 판의 내 수">
          {TALLY.map((t) => (
            <li key={t.key} className={t.key === "fixed" ? "" : "g-" + t.key}>
              <span>{t.label}</span> <b>{c.tally[t.key]}</b>
            </li>
          ))}
          <li>
            <span>힌트</span> <b>{c.hints}번</b>
          </li>
        </ul>
        <div className="coach-actions two">
          <button type="button" className="primary" onClick={onNew}>
            새 판
          </button>
          <button type="button" onClick={onClose}>
            처음 화면으로
          </button>
        </div>
      </div>
    );
  }

  if (!r) return null;

  // 물린 큰 실수. [최선수 보기]로 물렸으면 판에 그 화살표가 서 있다 - 그때만 AI의 수를 적는다.
  const takenBack = r.index > c.controls.last;
  if (takenBack) {
    const arrow = c.view.bestMove;
    const shown = r.best !== null && arrow !== null && splitMove(r.best).from === arrow.from && splitMove(r.best).to === arrow.to;
    return (
      <div className="coach-panel" role="status">
        <p>{shown ? "AI의 수를 판에 화살표로 그렸습니다. 같은 자리에서 다시 두세요." : "큰 실수를 물렸습니다. 다른 수를 찾아 두세요."}</p>
        {shown && <MoveCard r={r} showBest />}
      </div>
    );
  }

  return (
    <div className="coach-panel" role="status">
      <MoveCard r={r} showBest />
    </div>
  );
}
