// 외통 문제 - 번호 길에서 문제를 골라 푼다
//
//   고르기: 판(고른 문제의 국면) | 1수·2수·3수 → 몇 개 풀었나 → 번호 길 → [n번 풀기]
//   풀기:   MateSolve
//
// 판이 있는 화면의 짜임(learn.css 의 learn-fit)을 쓴다. 폰은 판 → 길 → 버튼 순으로 쌓는다. 엔진은
// 쓰지 않는다 - 둘 수 있는 수는 문제 데이터에 있다(janggi/mate.ts).
//
// 길은 순서를 보여 줄 뿐 잠그지 않는다. 아무 번호나 고를 수 있다.
//
// 푼 기록은 이 기기에만 남는다(janggi:mate-solved). 읽은 값이 그 모양이 아니면 빈 기록으로 시작하고,
// 다른 키는 건드리지 않는다.

import { useEffect, useMemo, useRef, useState } from "react";
import { usePersisted } from "../../hooks/usePersisted";
import { parseFen } from "../../janggi/board";
import { 이가 } from "../../janggi/korean";
import type { MatePuzzle } from "../../janggi/mate";
import { MATES, NO_SOLVED, isSolvedRecord, nextOf, numberOf, solvedIn, withSolved } from "../../janggi/mate";
import { SIDE_LABEL } from "../../janggi/pieces";
import { Board } from "../board/Board";
import { MateSolve } from "./MateSolve";

const GROUPS = [1, 2, 3].map((n) => ({ n, puzzles: MATES.filter((p) => p.n === n) }));

/**
 * 문제를 열 때 쪽을 맨 위로 올린다. 폰은 쪽 전체가 구르므로, 목록 아래에서 문제를 열면 풀기 화면이
 * 중간부터 보인다. 넓은 화면은 화면 칸(.page)이 구르는데, 풀기 화면은 칸 높이에 맞춰 서서 저절로 맨 위다.
 */
const toTop = () => document.scrollingElement?.scrollTo?.(0, 0);

/**
 * 길의 치수. 칸 사이 64, 위아래 여백 48(지금 칸의 반 32 + 도장). 1번이 맨 아래에서 시작해 위로 간다.
 * 가로 자리는 폭의 % 라 칸 폭이 달라도 같은 모양으로 굽는다.
 */
const STEP = 64;
const PAD = 48;
const spot = (i: number, count: number) => ({
  x: 50 + 30 * Math.sin(i * 0.9),
  y: PAD + (count - 1 - i) * STEP,
});

const noop = () => {};

export function MateScreen() {
  const [record, setRecord] = usePersisted("mate-solved", NO_SOLVED, isSolvedRecord);
  const [open, setOpen] = useState<MatePuzzle | null>(null);
  const solved = solvedIn(record, MATES);

  const firstLeft = (n: number, done: Set<string>) => {
    const list = GROUPS[n - 1].puzzles;
    return list.find((p) => !done.has(p.id)) ?? list[0];
  };
  /** 고른 문제. 판에 그 국면이 서고 아래 버튼이 그 번호를 말한다. 처음에는 아직 안 푼 첫 문제. */
  const [picked, setPicked] = useState<MatePuzzle>(() => firstLeft(1, solved));
  /** 방금 푼 문제. 돌아왔을 때 그 칸에 도장이 찍힌다. */
  const [fresh, setFresh] = useState<string | null>(null);

  const pathRef = useRef<HTMLDivElement>(null);
  const { puzzles } = GROUPS[picked.n - 1];
  const at = puzzles.indexOf(picked);

  // 고른 칸이 길의 가운데에 오게 길만 굴린다. 쪽은 움직이지 않는다.
  useEffect(() => {
    const box = pathRef.current;
    if (!open && box) box.scrollTop = spot(at, puzzles.length).y - box.clientHeight / 2;
  }, [open, at, puzzles]);

  const position = useMemo(() => parseFen(picked.fen), [picked]);

  const show = (p: MatePuzzle) => {
    setFresh(null);
    setOpen(p);
    toTop();
  };

  if (open) {
    const next = nextOf(open);
    return (
      <MateSolve
        key={open.id}
        puzzle={open}
        title={`${open.n}수 외통 · ${numberOf(open)}번`}
        onSolve={(id) => {
          setFresh(id);
          setRecord((r) => withSolved(r, id));
        }}
        onNext={next ? () => show(next) : null}
        onBack={() => {
          // 풀고 돌아오면 다음에 풀 칸을, 그냥 돌아오면 보던 칸을 고른다.
          setPicked(solved.has(open.id) ? firstLeft(open.n, solved) : open);
          setOpen(null);
        }}
      />
    );
  }

  const done = puzzles.filter((p) => solved.has(p.id)).length;
  const height = PAD * 2 + (puzzles.length - 1) * STEP;
  const spots = puzzles.map((_, i) => spot(i, puzzles.length));

  return (
    <div className="learn-fit mate-pick">
      <div className="learn-main">
        <div className="learn-head">
          <h2 className="learn-title">외통 문제</h2>
          <p className="muted">
            {picked.n}수 외통 · {at + 1}번 · {이가(SIDE_LABEL[position.turn])} 둡니다
            {picked.quiet ? " · 첫 수가 장군 아님" : ""}
          </p>
        </div>

        {/* 고른 문제를 미리 보는 판이다. 두는 것은 풀기 화면에서 한다. */}
        <div className="learn-stage">
          <Board
            board={position.board}
            flipped={position.turn === "han"}
            selected={null}
            targets={[]}
            lastMove={null}
            bestMove={null}
            onSquareClick={noop}
            onMove={noop}
            canPick={() => false}
          />
        </div>

        <div className="learn-desc">
          <div className="panel mate-road">
            <div className="seg" role="group" aria-label="몇 수 외통">
              {GROUPS.map((g) => (
                <button
                  key={g.n}
                  type="button"
                  className={picked.n === g.n ? "active" : ""}
                  aria-pressed={picked.n === g.n}
                  onClick={() => setPicked(firstLeft(g.n, solved))}
                >
                  {g.n}수
                </button>
              ))}
            </div>

            <p className="mate-count">
              <b>{done}</b> / {puzzles.length} 풂
            </p>
            <div className="mate-bar" aria-hidden="true">
              <i style={{ transform: `scaleX(${done / puzzles.length})` }} />
            </div>

            <div className="mate-path" ref={pathRef}>
              <div className="mate-track" style={{ height }}>
                <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
                  <polyline points={spots.map((p) => `${p.x},${p.y}`).join(" ")} />
                </svg>
                <ol aria-label={`${picked.n}수 외통`}>
                  {puzzles.map((p, i) => {
                    const isSolved = solved.has(p.id);
                    const isPicked = p === picked;
                    return (
                      <li key={p.id} style={{ left: `${spots[i].x}%`, top: spots[i].y }}>
                        <button
                          type="button"
                          className={"mate-step" + (isSolved ? " solved" : "") + (isPicked ? " active" : "")}
                          aria-pressed={isPicked}
                          aria-label={[`${i + 1}번`, isSolved && "풂", p.quiet && "첫 수가 장군 아님"]
                            .filter(Boolean)
                            .join(", ")}
                          onClick={() => setPicked(p)}
                        >
                          {i + 1}
                          {isSolved && (
                            <span className={"mate-stamp" + (p.id === fresh ? " fresh" : "")} aria-hidden="true">
                              풂
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>

            <button type="button" className="primary big" onClick={() => show(picked)}>
              {at + 1}번 풀기
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
