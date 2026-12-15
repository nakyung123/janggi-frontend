// 규칙·용어를 판으로 보여 주는 틀 - 장면(lessonScenes.ts) 하나를 판 위에서 차례로 재생한다
//
//   제목 · (몇 번째 장) → 판 → 장면 이름 · 설명 · 지금 일어난 일 한 줄 · 다시 보기 → 넘기기(규칙) 또는 말 목록(용어)
//
// 판이 있는 화면의 짜임(learn.css 의 learn-fit)을 쓴다. 넓은 화면은 판 | 오른쪽 칸, 폰은 위 순서로 쌓는다.
// 장면을 열면 단계가 STEP_MS 마다 하나씩 저절로 넘어간다. 판은 보기만 한다 - 기물이 집히지 않는다.
// 장군·외통이 맞는지는 장면 데이터의 주석과 테스트가 맡는다. 여기서는 그리기만 한다.

import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Board as BoardMap, Square } from "../../janggi/board";
import type { PieceChar, Side } from "../../janggi/pieces";
import { Board } from "../board/Board";
import type { Lesson } from "./lessonScenes";
import { START_SCORE } from "./lessonScenes";

/** 단계 사이 시간. 기물이 날아가는 0.22초와 "장군!" 이 떴다 지는 1.1초를 다 보고 넘어간다. */
const STEP_MS = 1500;

interface Frame {
  board: BoardMap;
  last: { from: Square; to: Square } | null;
  fly: { from: Square; to: Square; captured?: PieceChar; key: number } | null;
  callout: { text: string; key: number } | null;
  checkedKing: Square | null;
  marks: Square[];
  note: string;
}

const kingOf = (board: BoardMap, side: Side): Square | null =>
  (Object.entries(board).find(([, p]) => p === (side === "cho" ? "K" : "k"))?.[0] as Square | undefined) ?? null;

/** 장면을 단계마다의 판으로 펼친다. run 은 다시 보기 횟수 - 같은 단계라도 기물이 다시 날게 key 에 섞는다. */
function framesOf(lesson: Lesson, run: number): Frame[] {
  let board = lesson.board;
  // 짚는 점은 처음 판에만 둔다. 빈 칸만 찍는다(장면 데이터의 marks 주석).
  const marks = (lesson.marks ?? []).filter((s) => !board[s]);
  const frames: Frame[] = [{ board, last: null, fly: null, callout: null, checkedKing: null, marks, note: lesson.note }];
  lesson.steps.forEach((step, i) => {
    const key = run * 100 + i + 1;
    const callout = "callout" in step && step.callout ? { text: step.callout, key } : null;
    if ("move" in step) {
      const [from, to] = step.move;
      const captured = board[to];
      const next = { ...board };
      next[to] = next[from];
      delete next[from];
      board = next;
      frames.push({
        board,
        last: { from, to },
        fly: { from, to, captured, key },
        callout,
        checkedKing: step.checked ? kingOf(board, step.checked) : null,
        marks: [],
        note: step.note,
      });
    } else if ("pass" in step) {
      frames.push({ ...frames[frames.length - 1], fly: null, callout, note: step.note });
    } else {
      board = step.board;
      frames.push({ board, last: null, fly: null, callout, checkedKing: null, marks: [], note: step.note });
    }
  });
  return frames;
}

/** 장면을 열거나 다시 보면 처음 판에서 시작해 단계를 하나씩 넘긴다. */
function usePlay(lesson: Lesson) {
  const [run, setRun] = useState(0);
  const [at, setAt] = useState(0);
  const frames = useMemo(() => framesOf(lesson, run), [lesson, run]);

  useEffect(() => {
    setAt(0);
    if (frames.length < 2) return;
    let k = 0;
    const timer = window.setInterval(() => {
      k += 1;
      setAt(k);
      if (k >= frames.length - 1) window.clearInterval(timer);
    }, STEP_MS);
    return () => window.clearInterval(timer);
  }, [frames]);

  return { frame: frames[Math.min(at, frames.length - 1)], moving: frames.length > 1, replay: () => setRun((r) => r + 1) };
}

const noop = () => {};

interface Props {
  title: string;
  lessons: Lesson[];
  /** slides: 한 장씩 넘긴다(규칙). list: 말 목록에서 고른다(용어). */
  mode: "slides" | "list";
  /** 제목 아래 한 줄 */
  lead?: string;
}

export function LessonSlides({ title, lessons, mode, lead }: Props) {
  const [index, setIndex] = useState(0);
  const lesson = lessons[index];
  const { frame, moving, replay } = usePlay(lesson);
  const last = lessons.length - 1;
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const stage = useRef<HTMLDivElement>(null);

  const go = (next: number) => setIndex(Math.max(0, Math.min(last, next)));

  /**
   * 용어를 고른다. 폰은 판이 목록보다 위에 있어 목록을 누를 때 판이 화면 밖이다. 판으로 쪽을 올린다.
   * 넓은 화면은 판이 늘 옆에 있어 움직이지 않는다.
   */
  const pick = (next: number) => {
    go(next);
    if (window.matchMedia?.("(max-width: 900px)").matches) stage.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  };

  // 넘기는 화면은 ← → 로도 넘긴다. 글을 적는 칸은 이 화면에 없다.
  useEffect(() => {
    if (mode !== "slides") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setIndex((i) => Math.min(last, i + 1));
      if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, last]);

  return (
    <div className="learn-fit lesson">
      <div className="learn-main">
        <div className="learn-head">
          <h2 className="learn-title">{title}</h2>
          {lead && <p className="muted">{lead}</p>}
        </div>

        {/* 폰에서는 판을 옆으로 밀어 넘긴다. 판은 기물이 집히지 않아 손길을 쥐지 않는다. */}
        <div
          ref={stage}
          className="learn-stage"
          onPointerDown={(e) => {
            swipe.current = mode === "slides" ? { x: e.clientX, y: e.clientY } : null;
          }}
          onPointerUp={(e) => {
            const s = swipe.current;
            swipe.current = null;
            if (!s) return;
            const dx = e.clientX - s.x;
            if (Math.abs(dx) > 60 && Math.abs(e.clientY - s.y) < 40) go(index + (dx < 0 ? 1 : -1));
          }}
        >
          <Board
            board={frame.board}
            flipped={false}
            selected={null}
            targets={frame.marks}
            lastMove={frame.last}
            bestMove={null}
            checkedKing={frame.checkedKing}
            onSquareClick={noop}
            onMove={noop}
            canPick={() => false}
            flyMove={frame.fly}
            callout={frame.callout}
          />
        </div>

        <div className="learn-desc lesson-desc">
          <section className="panel lesson-card" aria-labelledby="lesson-title">
            <div className="lesson-card-head">
              <h3 className="learn-section-title" id="lesson-title">
                {lesson.title}
              </h3>
              {mode === "slides" && (
                <span className="muted lesson-count">
                  {index + 1} / {lessons.length}
                </span>
              )}
            </div>
            {lesson.lines.map((l) => (
              <p key={l}>{l}</p>
            ))}
            {lesson.extra === "score" && (
              <p className="lesson-score">
                <span className="cho">
                  초 <b>{START_SCORE.cho}</b>
                </span>
                <span className="han">
                  한 <b>{START_SCORE.han}</b>
                </span>
              </p>
            )}
            {frame.note && (
              <p className="lesson-note" role="status">
                {frame.note}
              </p>
            )}
            {moving && (
              <button type="button" className="lesson-replay" onClick={replay}>
                <RotateCcw size={20} strokeWidth={2} aria-hidden="true" />
                다시 보기
              </button>
            )}
            {lesson.small?.map((l) => (
              <p key={l} className="muted">
                {l}
              </p>
            ))}
          </section>

          {mode === "slides" ? (
            <div className="lesson-nav">
              <div className="lesson-dots" role="group" aria-label="장">
                {lessons.map((l, i) => (
                  <button
                    key={l.id}
                    type="button"
                    className={i === index ? "active" : ""}
                    aria-label={l.title}
                    aria-current={i === index ? "step" : undefined}
                    onClick={() => go(i)}
                  />
                ))}
              </div>
              <div className="lesson-buttons">
                <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="이전">
                  <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />
                </button>
                {index < last ? (
                  <button type="button" className="primary big" onClick={() => go(index + 1)}>
                    다음: {lessons[index + 1].title}
                    <ChevronRight size={20} strokeWidth={2} aria-hidden="true" />
                  </button>
                ) : (
                  <button type="button" className="primary big" onClick={() => go(0)}>
                    처음부터
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="lesson-terms" role="group" aria-label="용어">
              {lessons.map((l, i) => (
                <button
                  key={l.id}
                  type="button"
                  className={i === index ? "active" : ""}
                  aria-pressed={i === index}
                  onClick={() => pick(i)}
                >
                  {l.title}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
