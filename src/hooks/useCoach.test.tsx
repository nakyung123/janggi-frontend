// @vitest-environment jsdom
//
// 코치 대국의 상태 - 내 수를 재는 차례, 큰 실수에서 멈추기, 다시 두기, 늦은 답 버리기
//
// 엔진은 가짜(test/fakeEngine.ts)를 바로 넘긴다. 가짜 규칙은 기물이 한 칸씩만 가고, 한 국면 탐색(analyzeOnce)의
// 최선수는 합법수의 첫 수다. 시작 국면에서는 a1a2(차)라 시험이 두는 졸 수(a4a5, c4c5)는 늘 최선수가 아니다.
// 등급은 두 국면의 점수(onceScore)로 정한다 - 시작 국면은 초 60%, 둔 뒤는 시험마다 정한다.
// 시간은 진짜로 흐른다(합법수 0.06초, AI 탐색 0.18초, AI 뜸 0.45초).

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JanggiEngine } from "../engine/engine";
import { COACH_LIMITS } from "../engine/levels";
import type { PositionRef } from "../engine/types";
import type { EngineStatus } from "../engine/useEngine";
import { START_FEN } from "../janggi/board";
import { INACCURACY_SHOW_MS } from "../janggi/coach";
import { splitMove } from "../janggi/notation";
import { reviewAt, readLook } from "../janggi/review";
import { clearTroubles, lastTrouble } from "../report/errors";
import { FakeEngine } from "../test/fakeEngine";
import { useCoach } from "./useCoach";

vi.mock("../audio/sound", () => ({ playMoveSound: vi.fn(), playPickSound: vi.fn() }));

const fake = () => FakeEngine.current;
/** 초 승률이 p 가 되는 점수(review.ts 의 winChance 를 거꾸로). */
const scoreFor = (p: number) => Math.log(p / (1 - p)) / 0.18;
const START_KEY = `${START_FEN}|`;

interface Props {
  engine: JanggiEngine | null;
  engineStatus: EngineStatus;
  active: boolean;
}

function 띄운다() {
  return renderHook((p: Props) => useCoach({ ...p, variant: "janggi" }), {
    initialProps: { engine: fake() as unknown as JanggiEngine, engineStatus: "ready", active: true },
  });
}
type Hook = ReturnType<typeof 띄운다>;

/** 판을 눌러 둔다(기물 → 갈 곳). 화면과 같은 길이다. */
function 둔다(hook: Hook, move: string) {
  const { from, to } = splitMove(move);
  act(() => hook.result.current.view.onSquareClick(from));
  act(() => hook.result.current.view.onSquareClick(to));
}

/** 초로 18급과 한 판을 열고, 내 기물을 집을 수 있을 때까지 기다린다. */
async function 연다(hook: Hook) {
  act(() => hook.result.current.start("cho", "k18"));
  await waitFor(() => expect(hook.result.current.view.canPick("a4")).toBe(true));
  expect(hook.result.current.phase).toBe("mine");
}

/** 둔 뒤 국면(내 수 하나)의 점수를 정한다. 수마다 승률을 준다. */
function 둔뒤점수(byMove: Record<string, number>) {
  fake().onceScore = (ref: PositionRef) => {
    if (ref.moves.length === 0) return { score: scoreFor(0.6) };
    if (ref.moves.length === 1 && byMove[ref.moves[0]] !== undefined) return { score: scoreFor(byMove[ref.moves[0]]) };
    return { score: 0 };
  };
}

const 잠깐 = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

beforeEach(() => {
  fake().reset();
  clearTroubles();
  // a4a5: 60% → 35%(25%p, 큰 실수). c4c5: 60% → 50%(10%p, 아쉬운 수). e4e5: 60% → 58%(좋은 수).
  둔뒤점수({ a4a5: 0.35, c4c5: 0.5, e4e5: 0.58 });
});
afterEach(cleanup);

describe("멈춤", () => {
  it("큰 실수면 멈추고 AI 가 두지 않는다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "a4a5");
    await waitFor(() => expect(hook.result.current.phase).toBe("paused"));
    expect(hook.result.current.review?.grade).toBe("blunder");
    await 잠깐(800);
    expect(hook.result.current.phase).toBe("paused");
    expect(hook.result.current.controls.last).toBe(1);
    expect(fake().searches).toHaveLength(0);
  });

  it("아쉬운 수·좋은 수는 멈추지 않는다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "c4c5");
    // 아쉬운 수 뒤에는 AI 가 2초 뒤에 둔다(INACCURACY_SHOW_MS).
    await waitFor(() => expect(hook.result.current.controls.last).toBe(2), { timeout: 4000 });
    await waitFor(() => expect(hook.result.current.phase).toBe("mine"));
    expect(hook.result.current.review?.grade).toBe("inaccuracy");

    await waitFor(() => expect(hook.result.current.view.canPick("e4")).toBe(true));
    둔다(hook, "e4e5");
    await waitFor(() => expect(hook.result.current.controls.last).toBe(4));
    await waitFor(() => expect(hook.result.current.phase).toBe("mine"));
    expect(hook.result.current.review?.grade).toBe("good");
  });

  it("아쉬운 수 뒤에는 AI 가 2초 기다렸다 두고, 그동안 AI의 수 화살표가 선다. 좋은 수 뒤에는 기다리지 않는다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "c4c5");
    await waitFor(() => expect(hook.result.current.review?.grade).toBe("inaccuracy"));
    const 매김 = Date.now();
    expect(hook.result.current.view.bestMove).toEqual({ from: "a1", to: "a2" });
    await waitFor(() => expect(hook.result.current.controls.last).toBe(2), { timeout: 4000 });
    const 아쉬운수뒤 = Date.now() - 매김;
    expect(아쉬운수뒤).toBeGreaterThanOrEqual(INACCURACY_SHOW_MS);
    // AI 가 두면 화살표는 지운다(다음 내 차례에 남으면 힌트로 읽힌다).
    expect(hook.result.current.view.bestMove).toBeNull();

    await waitFor(() => expect(hook.result.current.view.canPick("e4")).toBe(true));
    둔다(hook, "e4e5");
    await waitFor(() => expect(hook.result.current.review?.grade).toBe("good"));
    const 좋은수매김 = Date.now();
    await waitFor(() => expect(hook.result.current.controls.last).toBe(4), { timeout: 4000 });
    expect(Date.now() - 좋은수매김).toBeLessThan(INACCURACY_SHOW_MS);
  });

  it("다시 두기는 내 수를 물리고 미리 잰 것을 다시 쓴다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "a4a5");
    await waitFor(() => expect(hook.result.current.phase).toBe("paused"));
    act(() => hook.result.current.retry());
    expect(hook.result.current.phase).toBe("mine");
    expect(hook.result.current.controls.last).toBe(0);
    await 잠깐(300);
    expect(fake().searches).toHaveLength(0);
    // 같은 국면에서 다시 두어도 그 국면은 한 번만 잰다.
    둔다(hook, "a4a5");
    await waitFor(() => expect(hook.result.current.phase).toBe("paused"));
    expect(fake().onceCalls.filter((c) => c.key === START_KEY)).toHaveLength(1);
  });

  it("재는 동안과 멈춘 동안에는 무르기가 잠기고, 내 차례가 되면 풀린다", async () => {
    // 판 조작 줄(BoardControls)은 cursor <= first 이면 [처음으로]·[무르기]를 잠근다.
    const hook = 띄운다();
    await 연다(hook);
    await waitFor(() => expect(fake().onceCalls).toHaveLength(1));
    fake().holdOnce = true;
    둔다(hook, "a4a5");
    expect(hook.result.current.phase).toBe("measuring");
    expect(hook.result.current.controls.first).toBe(hook.result.current.controls.cursor);
    act(() => fake().releaseOnce());
    await waitFor(() => expect(hook.result.current.phase).toBe("paused"));
    expect(hook.result.current.controls.cursor).toBe(1);
    expect(hook.result.current.controls.first).toBe(1);

    act(() => hook.result.current.keep());
    await waitFor(() => expect(hook.result.current.controls.last).toBe(2));
    await waitFor(() => expect(hook.result.current.phase).toBe("mine"));
    expect(hook.result.current.controls.first).toBe(0);
  });

  it("그대로 두기면 AI 가 둔다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "a4a5");
    await waitFor(() => expect(hook.result.current.phase).toBe("paused"));
    act(() => hook.result.current.keep());
    await waitFor(() => expect(hook.result.current.controls.last).toBe(2));
    expect(hook.result.current.phase).not.toBe("paused");
  });

  it("[최선수 보기]는 물리고 화살표를 띄운다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "a4a5");
    await waitFor(() => expect(hook.result.current.phase).toBe("paused"));
    const best = hook.result.current.review!.best!;
    act(() => hook.result.current.revealBest());
    expect(hook.result.current.phase).toBe("mine");
    expect(hook.result.current.controls.last).toBe(0);
    expect(hook.result.current.view.bestMove).toEqual(splitMove(best));
    expect(best).toBe("a1a2");
  });
});

describe("재기", () => {
  it("내 차례에 그 국면을 COACH_LIMITS 로 미리 잰다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    await waitFor(() => expect(fake().onceCalls).toHaveLength(1));
    expect(fake().onceCalls[0]).toMatchObject({ key: START_KEY, limits: COACH_LIMITS });
  });

  it("미리 재기가 끝나기 전에 두어도 미리 재기가 끊기지 않는다", async () => {
    // 진짜 엔진처럼 stop() 이 돌고 있는 한 국면 탐색을 끊게 한다. 합법수 훅(useAnalysis)은 국면이 바뀌면
    // stop() 을 부르므로, 내 수를 두자마자 그 훅의 국면이 바뀌면 덜 끝난 미리 재기가 끊긴다.
    fake().honorStop = true;
    fake().holdOnce = true;
    const hook = 띄운다();
    await 연다(hook);
    await waitFor(() => expect(fake().onceCalls).toHaveLength(1));
    둔다(hook, "c4c5");
    expect(hook.result.current.phase).toBe("measuring");
    await 잠깐(300);
    expect(fake().cutOnce).toBe(0);
    act(() => fake().releaseOnce());
    await waitFor(() => expect(hook.result.current.review).not.toBeNull());
    expect(hook.result.current.review!.scoreBefore).toBeCloseTo(scoreFor(0.6), 6);
    expect(hook.result.current.review!.best).toBe("a1a2");
  });

  it("재는 동안 aiSearching 은 거짓이고, analyzeOnce 의 실력은 모두 20 이다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    await waitFor(() => expect(fake().onceCalls).toHaveLength(1));
    fake().holdOnce = true;
    둔다(hook, "e4e5");
    expect(hook.result.current.phase).toBe("measuring");
    expect(hook.result.current.aiSearching).toBe(false);
    await 잠깐(300);
    expect(hook.result.current.phase).toBe("measuring");
    expect(hook.result.current.aiSearching).toBe(false);
    expect(fake().searches).toHaveLength(0);
    act(() => fake().releaseOnce());
    await waitFor(() => expect(hook.result.current.controls.last).toBe(2));
    expect(fake().onceCalls.length).toBeGreaterThanOrEqual(2);
    expect(fake().onceCalls.every((c) => c.skill === 20)).toBe(true);
  });

  it("같은 입력이면 코치의 등급이 복기(reviewAt)와 같다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "c4c5");
    await waitFor(() => expect(hook.result.current.review).not.toBeNull());
    const coach = hook.result.current.review!;
    const e = fake() as unknown as JanggiEngine;
    const look = async (moves: string[]) =>
      readLook(await e.analyzeOnce({ startFen: START_FEN, moves }, COACH_LIMITS), 0, false);
    const before = await look([]);
    const after = await look(["c4c5"]);
    const 복기 = await reviewAt(e, { startFen: START_FEN, moves: ["c4c5"], m: 0, before, after });
    expect(coach).toEqual(복기);
  });

  it("둔 뒤 재기가 실패하면 등급이 없고 remeasure 로 다시 잰다", async () => {
    const original = fake().analyzeOnce.bind(fake());
    let fail = true;
    const spy = vi.spyOn(fake(), "analyzeOnce").mockImplementation((ref, limits) =>
      fail && ref.moves.length === 1 ? Promise.reject(new Error("AI 가 멈췄습니다.")) : original(ref, limits)
    );
    try {
      const hook = 띄운다();
      await 연다(hook);
      둔다(hook, "e4e5");
      await waitFor(() => expect(hook.result.current.phase).toBe("failed"));
      expect(hook.result.current.review).toBeNull();
      expect(hook.result.current.tally).toEqual({ best: 0, good: 0, inaccuracy: 0, blunder: 0, fixed: 0 });
      expect(lastTrouble()?.where).toBe("코치 대국");
      await 잠깐(300);
      expect(fake().searches).toHaveLength(0);

      fail = false;
      act(() => hook.result.current.remeasure());
      await waitFor(() => expect(hook.result.current.review?.grade).toBe("good"));
      await waitFor(() => expect(hook.result.current.controls.last).toBe(2));
    } finally {
      spy.mockRestore();
    }
  });

  it("재는 중 화면을 떠나면 늦은 답을 버린다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    await waitFor(() => expect(fake().onceCalls).toHaveLength(1));
    fake().holdOnce = true;
    둔다(hook, "a4a5");
    await waitFor(() => expect(fake().onceCalls).toHaveLength(2));
    hook.rerender({ engine: null, engineStatus: "ready", active: false });
    expect(hook.result.current.phase).toBe("setup");
    act(() => fake().releaseOnce());
    await 잠깐(800);
    expect(hook.result.current.phase).toBe("setup");
    expect(hook.result.current.review).toBeNull();
    expect(hook.result.current.tally).toEqual({ best: 0, good: 0, inaccuracy: 0, blunder: 0, fixed: 0 });
    expect(fake().searches).toHaveLength(0);
  });

  it("힌트는 미리 잰 것을 쓴다", async () => {
    fake().holdOnce = true;
    const hook = 띄운다();
    await 연다(hook);
    await waitFor(() => expect(fake().onceCalls).toHaveLength(1));
    act(() => hook.result.current.controls.onHint());
    expect(hook.result.current.hintNote).toBe("힌트를 찾는 중…");
    act(() => fake().releaseOnce());
    await waitFor(() => expect(hook.result.current.hintNote).toMatch(/^AI의 수 /));
    expect(hook.result.current.view.bestMove).toEqual({ from: "a1", to: "a2" });
    expect(fake().onceCalls).toHaveLength(1);
  });

  it("내 수로 끝난 판 - 등급 하나를 매기고 멈추지 않고 끝난 판으로 간다", async () => {
    // a4a5 를 두면 한이 외통이라고 답한다(장군인데 둘 수가 없다).
    fake().probeAnswer = (ref) =>
      ref.moves.length === 1 && ref.moves[0] === "a4a5" ? { legal: [], checkers: ["a5"] } : null;
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "a4a5");
    await waitFor(() => expect(hook.result.current.phase).toBe("over"));
    expect(hook.result.current.result?.winner).toBe("cho");
    expect(hook.result.current.review).not.toBeNull();
    const t = hook.result.current.tally;
    expect(t.best + t.good + t.inaccuracy + t.blunder + t.fixed).toBe(1);
    await 잠깐(500);
    expect(fake().searches).toHaveLength(0);
  });
});

describe("판 요약", () => {
  it("tally 는 다시 둔 큰 실수를 fixed 로 센다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "a4a5");
    await waitFor(() => expect(hook.result.current.phase).toBe("paused"));
    act(() => hook.result.current.retry());
    await waitFor(() => expect(hook.result.current.view.canPick("e4")).toBe(true));
    둔다(hook, "e4e5");
    await waitFor(() => expect(hook.result.current.controls.last).toBe(2));
    expect(hook.result.current.tally).toEqual({ best: 0, good: 1, inaccuracy: 0, blunder: 0, fixed: 1 });
  });

  it("무르기는 되감은 수의 표시를 지우고 고친 큰 실수는 남긴다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    둔다(hook, "a4a5");
    await waitFor(() => expect(hook.result.current.phase).toBe("paused"));
    act(() => hook.result.current.retry());
    await waitFor(() => expect(hook.result.current.view.canPick("e4")).toBe(true));
    둔다(hook, "e4e5");
    await waitFor(() => expect(hook.result.current.controls.last).toBe(2));
    await waitFor(() => expect(hook.result.current.phase).toBe("mine"));
    act(() => hook.result.current.controls.onUndo());
    expect(hook.result.current.controls.last).toBe(0);
    expect(hook.result.current.tally).toEqual({ best: 0, good: 0, inaccuracy: 0, blunder: 0, fixed: 1 });
  });
});

describe("힌트 횟수", () => {
  it("힌트를 본 국면을 센다. 같은 국면은 다시 봐도 한 번이고, 무르기로 되감아도 줄지 않는다", async () => {
    const hook = 띄운다();
    await 연다(hook);
    expect(hook.result.current.hints).toBe(0);
    act(() => hook.result.current.controls.onHint());
    expect(hook.result.current.hints).toBe(1);
    // 같은 국면에서 또 눌러도(누를 수 없게 잠기지만) 늘지 않는다.
    act(() => hook.result.current.controls.onHint());
    expect(hook.result.current.hints).toBe(1);

    둔다(hook, "e4e5");
    await waitFor(() => expect(hook.result.current.controls.last).toBe(2));
    await waitFor(() => expect(hook.result.current.controls.canHint).toBe(true));
    act(() => hook.result.current.controls.onHint());
    expect(hook.result.current.hints).toBe(2);

    // 무르면 첫 국면으로 돌아온다. 센 것은 그대로이고, 첫 국면에서 다시 봐도 늘지 않는다.
    act(() => hook.result.current.controls.onUndo());
    expect(hook.result.current.controls.last).toBe(0);
    expect(hook.result.current.hints).toBe(2);
    await waitFor(() => expect(hook.result.current.controls.canHint).toBe(true));
    act(() => hook.result.current.controls.onHint());
    expect(hook.result.current.hints).toBe(2);

    // 새 판이면 0 부터.
    act(() => hook.result.current.restart());
    expect(hook.result.current.hints).toBe(0);
  });
});
