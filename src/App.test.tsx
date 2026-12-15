// @vitest-environment jsdom
//
// 화면 + 엔진 테스트 — 진짜 App 을 띄워 판을 누르고, 가짜 엔진과 둔다
//
// 순수 로직 테스트가 못 잡은 버그는 React effect 와 엔진이 얽힌 자리에서 났다
// (docs/DECISIONS.md '테스트는 순수 로직만' · 사건 '무르고 같은 수를…' '직접 입력 시계…').
// 여기서는 판을 눌러 두고, 엔진이 제때 두는지, 버튼·목록이 언제 잠기고 열리는지를 본다.
//
// 엔진(wasm)만 가짜로 바꿔 끼운다(test/fakeEngine.ts). 시간은 진짜로 흐른다 - 가짜 시계는
// 엔진 응답·React 갱신과 얽혀 멈춘 것처럼 보이기 쉽다. 한 판이 1~2초 걸린다.

import "./test/browser";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { positionKey } from "./engine/types";
import { writeStored } from "./hooks/usePersisted";
import type { ArchivedGame } from "./janggi/archive";
import { RESIGN_ON_ABANDON_PLIES } from "./janggi/archive";
import type { Square } from "./janggi/board";
import { START_FEN, parseFen } from "./janggi/board";
import type { HistoryEntry } from "./janggi/history";
import { nextEntry, startHistory } from "./janggi/history";
import { describeMove, splitMove } from "./janggi/notation";
import type { Side } from "./janggi/pieces";
import { sideOf } from "./janggi/pieces";
import { reviewMove } from "./janggi/review";
import type { EndgamePosition } from "./janggi/endgame";
import { numberOf, positionsOf } from "./janggi/endgame";
import { FakeEngine } from "./test/fakeEngine";

vi.mock("./engine/engine", async () => ({
  JanggiEngine: (await import("./test/fakeEngine")).FakeEngine,
}));

/*
 * 밖으로 나가는 측정을 가로채 이름만 모은다. 진짜 `track` 은 `sendBeacon` 으로
 * 던지는데, 테스트에서 그걸 들여다보려면 beacon 을 흉내 내야 하고 **그러면 beacon 이
 * 아니라 내 흉내를 시험하게 된다.** 보내는 함수 자체를 바꿔 끼우는 쪽이 짧고 정확하다.
 *
 * `track` 만 내보내는 것으로 충분하다 - 화면 쪽에서 이 파일에서 가져다 쓰는 것이 그것
 * 하나다(`startTracking` 은 `main.tsx` 만 쓰고, 테스트는 App 을 바로 띄운다).
 */
const 보냄 = vi.hoisted(() => ({ 이름들: [] as string[] }));
vi.mock("./report/events", () => ({
  track: (name: string) => {
    보냄.이름들.push(name);
  },
}));
const 보낸횟수 = (name: string) => 보냄.이름들.filter((n) => n === name).length;

const engine = () => FakeEngine.current;

beforeEach(() => {
  localStorage.clear();
  engine().reset();
  보냄.이름들.length = 0;
});
afterEach(cleanup);

// --- 판 다루기 ---------------------------------------------------------------

const piece = (square: string) => document.querySelector(`[data-piece="${square}"]`);
/** 지금 집어 들 수 있는 기물. 내 차례이고 엔진이 합법수를 알려 줬을 때만 생긴다. */
const pickable = () => document.querySelectorAll(".piece:not(.fixed)");
const passButton = () => screen.getByRole("button", { name: "한수쉼" }) as HTMLButtonElement;
const hintButton = () => screen.getByRole("button", { name: "힌트" }) as HTMLButtonElement;

/** 교차점의 화면 좌표. 판의 화면 크기를 SVG 좌표 그대로 뒀다(test/browser.ts). */
function pointOf(square: string) {
  const hit = document.querySelector(`.hit[data-square="${square}"]`)!;
  return { clientX: Number(hit.getAttribute("cx")), clientY: Number(hit.getAttribute("cy")) };
}

/** 기물을 끌어 옮긴다 - 사람이 판에서 하는 그대로(기물을 누르고, 갈 곳에서 뗀다). */
function drag(from: string, to: string) {
  fireEvent.pointerDown(piece(from)!, { ...pointOf(from), pointerId: 1 });
  fireEvent.pointerUp(document.querySelector("svg.board")!, { ...pointOf(to), pointerId: 1 });
}

/** App 을 띄우고 첫 국면의 합법수가 올 때까지(기물을 집을 수 있을 때까지) 기다린다. */
async function start() {
  render(<App />);
  await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
}

/** 엔진이 n 번째 수를 내놓고, 그 수가 판에 놓일 때까지 기다린다. 놓인 수를 돌려준다. */
async function engineReply(n: number, timeout = 3000) {
  await waitFor(() => expect(engine().answers.length).toBeGreaterThanOrEqual(n), { timeout });
  const move = engine().answers[n - 1];
  const { from, to } = splitMove(move);
  await waitFor(
    () => {
      expect(piece(to)).not.toBeNull();
      expect(piece(from)).toBeNull();
    },
    { timeout }
  );
  return move;
}

// --- 테스트 ------------------------------------------------------------------

describe("엔진과 한 판", () => {
  it("무르고 같은 수를 다시 두면 엔진이 다시 둔다", async () => {
    // 엔진은 같은 국면에서 두 번 두지 않으려고 '이 국면에서 뒀다' 를 기억한다. 무를 때 그
    // 기억을 버리지 않으면, 같은 수로 같은 국면이 돌아왔을 때 엔진이 영영 두지 않는다.
    await start();
    drag("c4", "c5");
    const first = await engineReply(1);

    fireEvent.click(screen.getByRole("button", { name: /무르기/ }));
    await waitFor(() => expect(piece("c4")).not.toBeNull());
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));

    drag("c4", "c5");
    const again = await engineReply(2);
    expect(again).toBe(first);
  });

  it("시계가 도는 동안에도 탐색을 다시 시작하지 않고 끝까지 가서 둔다", async () => {
    // 엔진이 쓸 시간을 정하는 값이 렌더마다 새 객체면, 시계가 깎일 때마다(0.2초) 탐색 설정이
    // 바뀐 것으로 읽혀 탐색이 끊기고 다시 시작한다. 탐색이 끝날 틈이 없어 엔진이 두지 않는다.
    engine().searchMs = 900; // 시계가 네 번 넘게 깎이는 동안
    await start();
    drag("c4", "c5");
    await engineReply(1, 4000);

    const afterMine = positionKey({ startFen: START_FEN, moves: ["c4c5"] });
    expect(engine().searches.filter((k) => k === afterMine)).toHaveLength(1);
  });

  it("한수쉼은 내 국면의 합법수를 받기 전에는 잠겨 있다", async () => {
    // 버튼을 '내 차례인가' 로만 잠그면, 엔진이 둔 직후 합법수가 오기 전에 눌러도 아무 일이 없다.
    await start();
    expect(passButton().disabled).toBe(false);

    // 엔진이 둔 뒤의 국면(내 차례)만 합법수를 붙잡아 둔다.
    engine().holdProbe = (ref) => ref.moves.length === 2;
    drag("c4", "c5");
    await engineReply(1);
    await waitFor(() => expect(engine().heldProbes).toBe(1));
    expect(pickable()).toHaveLength(0);
    expect(passButton().disabled).toBe(true);

    act(() => engine().releaseProbes());
    await waitFor(() => expect(passButton().disabled).toBe(false));
    expect(pickable().length).toBeGreaterThan(0);
  });
});

describe("힌트", () => {
  const arrow = () => document.querySelector("svg.board .best-arrow");
  /** 대국 칸(연습 중이면 연습 칸) 제목 줄 오른쪽의 덧말 */
  const panelMeta = () => document.querySelector(".panel-title .panel-meta")?.textContent ?? null;

  it("내 차례에 누르면 엔진이 고른 수가 화살표와 덧말로 선다", async () => {
    await start();
    fireEvent.click(hintButton());

    await waitFor(() => expect(arrow()).not.toBeNull());
    const asked = engine().onceCalls;
    expect(asked).toHaveLength(1);
    const move = asked[0].answer!;
    const { from, to } = splitMove(move);

    // 화살표의 두 끝이 그 수의 출발·도착 교차점이다.
    const line = arrow()!;
    expect([line.getAttribute("x1"), line.getAttribute("y1")].map(Number)).toEqual(
      Object.values(pointOf(from))
    );
    expect([line.getAttribute("x2"), line.getAttribute("y2")].map(Number)).toEqual(
      Object.values(pointOf(to))
    );
    expect(panelMeta()).toBe(`AI의 수 ${describeMove(move, parseFen(START_FEN).board).short}`);

    // 급수와 상관없이 가장 센 설정으로, 정한 탐색량으로 찾는다.
    expect(asked[0].skill).toBe(20);
    expect(asked[0].limits).toEqual({ nodes: 300_000, movetimeMs: 3_000 });

    // 같은 국면에서 다시 누르면 다시 찾지 않는다.
    expect(hintButton().disabled).toBe(true);
  });

  it("엔진 차례에는 눌리지 않고, 내 차례가 되면 눌린다", async () => {
    engine().searchMs = 400;
    await start();
    drag("c4", "c5");
    await waitFor(() => expect(hintButton().disabled).toBe(true));
    await engineReply(1);
    await waitFor(() => expect(hintButton().disabled).toBe(false));
  });

  it("무르고 [다시]로 간 국면이 엔진 쪽 차례면 눌리지 않는다", async () => {
    // 엔진은 기보 끝에서만 둔다. 되짚은 국면은 엔진 쪽 차례여도 판이 열리는데, 여기서 찾으면
    // 상대 기물의 수를 'AI의 수' 로 보인다.
    await start();
    drag("c4", "c5");
    await engineReply(1);
    await waitFor(() => expect(hintButton().disabled).toBe(false));

    fireEvent.click(screen.getByRole("button", { name: /무르기/ }));
    await waitFor(() => expect(piece("c4")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "다시" }));
    await waitFor(() => expect(piece("c5")).not.toBeNull());
    // 그 국면의 합법수가 와서 판이 열린 뒤에 본다 - 합법수 전이라 잠긴 것과 가른다.
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    expect(hintButton().disabled).toBe(true);
  });

  it("내 국면의 합법수를 받기 전에는 잠겨 있다", async () => {
    // 엔진이 둔 직후에는 설정을 내 차례 것(실력 20)으로 바꾸는 일이 합법수 묻기보다 먼저 줄에
    // 선다. 합법수가 왔으면 설정도 바뀌어 있다 - 그 전에 열면 상대 급수의 세기로 찾을 수 있다.
    await start();
    engine().holdProbe = (ref) => ref.moves.length === 2;
    drag("c4", "c5");
    await engineReply(1);
    await waitFor(() => expect(engine().heldProbes).toBe(1));
    expect(hintButton().disabled).toBe(true);

    act(() => engine().releaseProbes());
    await waitFor(() => expect(hintButton().disabled).toBe(false));
  });

  it("수를 두면 화살표와 덧말이 사라진다", async () => {
    await start();
    fireEvent.click(hintButton());
    await waitFor(() => expect(arrow()).not.toBeNull());

    drag("c4", "c5");
    await waitFor(() => expect(arrow()).toBeNull());
    expect(panelMeta() ?? "").not.toMatch(/^AI의 수/);
    await engineReply(1);
    expect(arrow()).toBeNull();
  });

  it("찾는 동안 수를 두면 늦게 온 힌트는 버린다", async () => {
    // 늦게 온 답을 새 국면의 것으로 읽으면 엉뚱한 자리에 화살표가 선다.
    engine().holdOnce = true;
    await start();
    fireEvent.click(hintButton());
    await waitFor(() => expect(panelMeta()).toBe("힌트를 찾는 중…"));

    drag("c4", "c5");
    await engineReply(1);
    act(() => engine().releaseOnce());
    await waitFor(() => expect(hintButton().disabled).toBe(false));
    expect(arrow()).toBeNull();
  });

  it("끝난 판에서는 눌리지 않는다", async () => {
    await start();
    engine().probeAnswer = (ref) =>
      ref.moves.length === 2 ? { checkers: ["e3"], legal: ["e2e2"] } : null;
    drag("c4", "c5");
    await engineReply(1);
    await waitFor(() => expect(document.querySelector(".dialog.result")).not.toBeNull());
    expect(hintButton().disabled).toBe(true);
  });

  it("힌트를 쓴 판도 끝나면 기보 목록에 평소대로 들어간다", async () => {
    // 힌트를 쓴 판도 전적에 그대로 센다(2026-11-02 사용자 결정). 쓴 것을 어디에도 적지 않는다.
    await start();
    fireEvent.click(hintButton());
    await waitFor(() => expect(arrow()).not.toBeNull());
    // 기권은 한 수라도 둔 뒤에 열린다.
    drag("c4", "c5");
    await engineReply(1);

    fireEvent.click(screen.getByRole("button", { name: "기권" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "기권" }));
    await waitFor(() => expect(document.querySelector(".dialog.result")).not.toBeNull());

    const saved = JSON.parse(localStorage.getItem("janggi:games") ?? "[]") as { result: { kind: string } }[];
    expect(saved).toHaveLength(1);
    expect(saved[0].result.kind).toBe("resign");
  });
});

describe("실수한 곳부터 다시", () => {
  /*
   * 복기를 마친 판 하나. 내가 잡은 쪽(기본은 초)의 둘째 수가 큰 실수다 - 초면 셋째 수 e4e5,
   * 한이면 넷째 수 e7e6. 기보 목록은 등급을 승률 하락에서 다시 매기므로(archive.ts 의 regrade)
   * 점수로 정한다. 점수는 초 기준이라 한의 큰 실수는 점수가 오른다.
   */
  const 수순 = ["c4c5", "c7c6", "e4e5", "e7e6"];
  const 큰실수 = {
    cho: { played: "e4e5", best: "a4a5", scoreAfter: -8 },
    han: { played: "e7e6", best: "a7a6", scoreAfter: 8 },
  } as const;
  function 복기한판(mySide: keyof typeof 큰실수 = "cho") {
    const 실수 = 큰실수[mySide];
    const history = startHistory(START_FEN);
    for (const m of 수순) {
      const { from, to } = splitMove(m);
      history.push(nextEntry(history[history.length - 1].fen, from, to));
    }
    const reviewed = 수순.map((m, i) =>
      reviewMove({
        index: i + 1,
        mover: i % 2 === 0 ? "cho" : "han",
        before: parseFen(history[i].fen).board,
        after: parseFen(history[i + 1].fen).board,
        played: m,
        best: m === 실수.played ? 실수.best : m,
        replyPv: [],
        scoreBefore: 0,
        scoreAfter: m === 실수.played ? 실수.scoreAfter : 0,
        bestGivesCheck: false,
      })
    );
    return {
      id: "reviewed-1",
      endedAt: Date.now() - 60_000,
      mySide,
      levelId: "k12",
      levelName: "12급",
      variant: "janggi",
      result: { kind: "resign", winner: mySide === "cho" ? "han" : "cho" },
      history,
      reviewed,
    };
  }

  const 다시두기 = () => screen.queryByRole("button", { name: "이 수 전부터 다시 두기" });
  const 이전 = () => fireEvent.click(screen.getByRole("button", { name: /이전|무르기/ }));
  const 연습칸 = () => document.querySelector(".panel.practice");
  const 저장된판들 = () => JSON.parse(localStorage.getItem("janggi:games") ?? "[]") as { id: string }[];

  /** 대국 탭에서 한 수 두고(두던 판), 기보 탭에서 복기한 판을 연다. 판은 마지막 수(한의 수)에 선다. */
  async function 복기한판을연다(mySide: keyof typeof 큰실수 = "cho") {
    localStorage.setItem("janggi:games", JSON.stringify([복기한판(mySide)]));
    await start();
    drag("c4", "c5");
    await engineReply(1);
    fireEvent.click(screen.getByRole("button", { name: /^기보/ }));
    await waitFor(() => expect(document.querySelectorAll(".game-card")).toHaveLength(1));
    fireEvent.click(document.querySelector(".game-card")!);
    await screen.findByRole("button", { name: "다시 복기" });
  }

  it("내가 둔 큰 실수 자리에만 단추가 서고, 지난 판에는 힌트가 없다", async () => {
    await 복기한판을연다();
    expect(screen.queryByRole("button", { name: "힌트" })).toBeNull();
    expect(다시두기(), "4수째 - 한의 수").toBeNull();
    이전();
    expect(다시두기(), "3수째 - 나의 큰 실수").not.toBeNull();
    이전();
    expect(다시두기(), "2수째 - 한의 수").toBeNull();
    이전();
    expect(다시두기(), "1수째 - 나의 최선수").toBeNull();
  });

  it("판 위 등급 표는 아쉬운 수·큰 실수에만, 그 수로 기물이 도착한 자리에 붙는다", async () => {
    await 복기한판을연다();
    const 표 = () => document.querySelector(".board .grade-badge");
    expect(표(), "4수째 - 한의 최선수").toBeNull();
    이전();
    expect(표()?.textContent, "3수째 - 나의 큰 실수").toBe("큰 실수");
    expect(표()?.getAttribute("data-square"), "e4e5 의 도착 자리").toBe("e5");
    이전();
    expect(표(), "2수째 - 최선수").toBeNull();
  });

  it("누르면 그 수를 두기 전 국면이 서고, 내가 두면 엔진이 이어 둔다. 두던 판은 그대로다", async () => {
    await 복기한판을연다();
    const 두던판 = localStorage.getItem("janggi:game");
    이전();
    fireEvent.click(다시두기()!);

    // 큰 실수(e4e5)를 두기 전 국면 - 앞의 두 수는 둔 채로, e4 의 졸은 아직 제자리다.
    await waitFor(() => expect(연습칸()).not.toBeNull());
    expect(piece("c5")).not.toBeNull();
    expect(piece("c6")).not.toBeNull();
    expect(piece("e4")).not.toBeNull();
    expect(piece("e5")).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 복기" })).toBeNull();
    expect(연습칸()!.textContent).toContain("초의 2번째 수(75졸65) 전 국면부터 12급과 다시 둡니다.");

    // 연습 시작 국면 앞으로는 되짚지 않는다.
    expect((screen.getByRole("button", { name: "처음으로" }) as HTMLButtonElement).disabled).toBe(true);

    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    drag("a4", "a5");
    await engineReply(2);
    expect(piece("a5")).not.toBeNull();

    // 무르면 연습 시작 국면까지만 간다.
    fireEvent.click(screen.getByRole("button", { name: /무르기/ }));
    await waitFor(() => expect(piece("a4")).not.toBeNull());
    expect((screen.getByRole("button", { name: "처음으로" }) as HTMLButtonElement).disabled).toBe(true);

    // 복기로 돌아가면 보던 수(큰 실수)에 선다.
    fireEvent.click(screen.getByRole("button", { name: "복기로 돌아가기" }));
    await waitFor(() => expect(다시두기()).not.toBeNull());
    expect(piece("e5")).not.toBeNull();

    // 대국 탭의 두던 판은 그대로다.
    fireEvent.click(screen.getByRole("button", { name: "대국" }));
    await waitFor(() => expect(piece("c5")).not.toBeNull());
    expect(localStorage.getItem("janggi:game")).toBe(두던판);
  });

  it("무르고 [다시]로 간 엔진 쪽 차례에는 힌트가 눌리지 않는다", async () => {
    await 복기한판을연다();
    이전();
    fireEvent.click(다시두기()!);
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    drag("a4", "a5");
    await engineReply(2);

    fireEvent.click(screen.getByRole("button", { name: /무르기/ }));
    await waitFor(() => expect(piece("a4")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "다시" }));
    await waitFor(() => expect(piece("a5")).not.toBeNull());
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    expect(hintButton().disabled).toBe(true);
  });

  it("한을 잡은 판은 대국 탭이 초여도 한으로 두고, 엔진은 초의 수만 둔다", async () => {
    // 연습 판의 쪽은 그 판에서 잡은 쪽이다. 대국 탭의 쪽을 따르면 엔진이 내 쪽(한)의 수를 둔다.
    await 복기한판을연다("han");
    // 마지막 수(한의 e7e6)가 큰 실수라 되짚지 않고 연다.
    fireEvent.click(다시두기()!);
    await waitFor(() => expect(연습칸()).not.toBeNull());
    expect(연습칸()!.textContent).toContain("한의 2번째 수");

    // 시작 국면은 한(나)의 차례다. 엔진은 두지 않고, 내가 기물을 집는다.
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    expect(engine().answers, "대국 탭에서 받은 한 수뿐").toHaveLength(1);
    // [힌트]도 한(나)의 차례에 열린다. 대국 탭의 쪽(초)으로 차례를 보면 여기서 잠긴다.
    await waitFor(() => expect(hintButton().disabled).toBe(false));

    drag("a7", "a6");
    const reply = await engineReply(2);
    const 받기전 = ["c4c5", "c7c6", "e4e5", "a7a6"].reduce((fen, m) => {
      const { from, to } = splitMove(m);
      return nextEntry(fen, from, to).fen;
    }, START_FEN);
    expect(sideOf(parseFen(받기전).board[splitMove(reply).from]!)).toBe("cho");
  });

  it("연습 판은 끝나도 기보 목록에 들지 않고 결과 창도 뜨지 않는다", async () => {
    await 복기한판을연다();
    이전();
    fireEvent.click(다시두기()!);
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));

    // 내가 두고 엔진이 받은 국면(앞 두 수 + 둘)을 외통으로 꾸민다. 차례인 초(나)가 진다.
    engine().probeAnswer = (ref) =>
      ref.moves.length === 4 && ref.moves[2] === "a4a5" ? { checkers: ["e3"], legal: ["e2e2"] } : null;
    drag("a4", "a5");
    await engineReply(2);

    await waitFor(() => expect(연습칸()!.textContent).toContain("외통 - 한이 이겼습니다."));
    expect(document.querySelector(".dialog.result")).toBeNull();
    expect(저장된판들().map((g) => g.id)).toEqual(["reviewed-1"]);

    // 처음부터 다시 두면 연습 시작 국면으로 돌아간다.
    fireEvent.click(screen.getByRole("button", { name: "처음부터 다시" }));
    await waitFor(() => expect(piece("a4")).not.toBeNull());
    expect(piece("a5")).toBeNull();
  });
});

/*
 * 판이 끝나는 길은 다섯이고(status.ts 의 outcomeOf), 어느 길로 끝나든 그 뒤는 똑같다 -
 * 결과 창이 뜨고, 더 못 두게 잠기고, 기보에 올라간다. 판정 자체는 순수 로직이라
 * status.test.ts·clock.test.ts 가 길마다 따로 본다(외통 4개, 수 제한 7개, 시간패 6개).
 *
 * 여기서는 그 **뒤**를 본다. 판정이 섰을 때 화면과 저장이 실제로 따라오는가.
 * 길마다 되풀이하지 않는 까닭은 그 뒤가 한 몸이기 때문이다 - outcome 하나를 보고
 * 창을 띄우고 저장한다. 길을 하나 더 보태도 같은 줄을 다시 밟을 뿐이다.
 *
 * 대신 **들어오는 길이 다른** 둘을 고른다. 외통은 엔진이 알려 준 국면에서 서고,
 * 시간패는 국면과 무관하게 시계에서 선다. 둘은 코드가 갈린다.
 */
describe("판의 칸 이름", () => {
  // E2E 가 칸을 역할과 이름으로 찾아 사람의 수를 둔다(e2e/app-page.ts). 이름은 기보 좌표 + 기물이다.
  const grid = () => screen.getByRole("grid", { name: "장기판" });
  const cells = () => within(grid()).getAllByRole("gridcell");

  it("교차점 90개에 좌표와 기물로 이름이 붙고, 수를 두면 바뀐다", async () => {
    await start();
    expect(within(grid()).getAllByRole("row")).toHaveLength(10);
    expect(cells()).toHaveLength(90);
    // c4 는 초의 졸, c5 는 빈 자리다. 기보 좌표로 73, 63 이다.
    expect(within(grid()).getByRole("gridcell", { name: "73 초 졸" })).toBeTruthy();
    expect(within(grid()).getByRole("gridcell", { name: "63" })).toBeTruthy();

    drag("c4", "c5");
    await engineReply(1);
    expect(within(grid()).getByRole("gridcell", { name: "63 초 졸" })).toBeTruthy();
    expect(within(grid()).getByRole("gridcell", { name: "73" })).toBeTruthy();
  });

  it("가로줄은 화면에 보이는 위에서 아래 순서이고, 판을 뒤집으면 같이 뒤집힌다", async () => {
    await start();
    // 뒤집지 않은 판의 왼쪽 위는 a10(기보 좌표 11), 뒤집은 판은 i1(09)이다.
    expect(cells()[0].getAttribute("aria-label")).toMatch(/^11( |$)/);
    fireEvent.click(screen.getByRole("button", { name: "판 뒤집기" }));
    expect(cells()[0].getAttribute("aria-label")).toMatch(/^09( |$)/);
  });
});

describe("판이 끝나면", () => {
  const 기권버튼 = () => screen.getByRole("button", { name: "기권" }) as HTMLButtonElement;
  const 결과창 = () => document.querySelector(".dialog.result");

  it("외통이 나면 결과 창이 뜨고, 더 못 두고, 기보에 올라간다", async () => {
    await start();

    // 내가 두고 엔진이 받은 그 국면(2수째)을 외통으로 꾸민다.
    // 장군을 맞았고(checkers) 한수쉼 말고는 둘 게 없는(legal) 상태다.
    engine().probeAnswer = (ref) =>
      ref.moves.length === 2 ? { checkers: ["e3"], legal: ["e2e2"] } : null;

    drag("c4", "c5");
    await engineReply(1);

    const dialog = await waitFor(() => {
      const d = 결과창();
      expect(d).not.toBeNull();
      return d!;
    });
    expect(dialog.textContent).toContain("외통");
    // 차례인 쪽(초, 나)이 진다.
    expect(dialog.textContent).toContain("한이 이겼습니다");

    // 끝난 판에서 기권 버튼이 살아 있으면 끝난 판을 또 기권할 수 있다.
    expect(기권버튼().disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    fireEvent.click(screen.getByRole("button", { name: /^기보/ }));
    await waitFor(() => expect(document.querySelectorAll(".game-card")).toHaveLength(1));
  });

  it("시간패로 끝난 판을 되살려도 끝난 판으로 돌아온다", async () => {
    /*
     * 시계는 저장하지 않는다(savedGame.ts). 그래서 되살릴 때 시계가 새로 가득 차는데,
     * 시간패까지 같이 잊으면 **시간을 다 써서 진 판이 멀쩡한 판으로 되살아난다.**
     * 새로고침 한 번으로 진 판을 이어 둘 수 있게 되는 셈이다.
     */
    localStorage.setItem(
      "janggi:game",
      JSON.stringify({
        id: "flagged-1",
        history: [
          { fen: START_FEN, move: null, notation: "시작", mover: null, score: null },
          {
            fen: "rnba1abnr/4k4/1c5c1/p1p1p1p1p/9/2P6/P1P1P1P1P/1C5C1/4K4/RNBA1ABNR b - - 0 1",
            move: "c4c5",
            notation: "73졸63",
            mover: "cho",
            score: null,
          },
        ],
        cursor: 1,
        resigned: null,
        flagged: "cho",
      })
    );

    render(<App />);

    const dialog = await waitFor(() => {
      const d = 결과창();
      expect(d).not.toBeNull();
      return d!;
    });
    expect(dialog.textContent).toContain("시간패");
    expect(dialog.textContent).toContain("한이 이겼습니다");

    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(기권버튼().disabled).toBe(true);
    // 끝난 판이라 기물을 집을 수 없다.
    expect(pickable()).toHaveLength(0);
  });
});

/*
 * 전적은 판이 끝난 순간의 급수·쪽으로 센다(hooks/stats.ts). 두는 중에 바꿀 수 있으면 다른
 * 급수와 둔 판이 그 급수의 전적에 든다. 그래서 내가 첫 수를 두면 쪽·급수를 잠근다.
 * '판의 첫 수' 가 아니다 - 한을 잡으면 엔진이 판이 놓이자마자 두므로, 그것으로 잠그면
 * 한을 잡은 사람은 바꿀 틈이 없다.
 */
describe("쪽·급수는 내가 첫 수를 두면 잠긴다", () => {
  const 패널 = () => document.querySelector(".panel.play") as HTMLElement;
  const 쪽 = (name: "초" | "한") => within(패널()).getByRole("button", { name }) as HTMLButtonElement;
  const 급수 = () => within(패널()).getByRole("combobox", { name: /상대 급수/ }) as HTMLButtonElement;
  const 시계 = () => within(패널()).getByRole("button", { name: "시계 없음" }) as HTMLButtonElement;
  const 확인창 = () => screen.getByRole("alertdialog");
  const 칸 = (name: string) =>
    within(screen.getByRole("grid", { name: "장기판" })).queryByRole("gridcell", { name });

  it("첫 수를 두면 쪽·급수가 잠기고 시계는 열려 있다. 끝난 판에서 새 대국을 누르면 풀린다", async () => {
    await start();
    expect(쪽("한").disabled).toBe(false);
    expect(급수().disabled).toBe(false);

    drag("c4", "c5");
    await engineReply(1);
    expect(쪽("초").disabled).toBe(true);
    expect(쪽("한").disabled).toBe(true);
    expect(급수().disabled).toBe(true);
    expect(시계().disabled).toBe(false);

    // 기권으로 끝낸다. 끝난 판도 잠겨 있다.
    fireEvent.click(within(패널()).getByRole("button", { name: "기권" }));
    fireEvent.click(within(확인창()).getByRole("button", { name: "기권" }));
    fireEvent.click(await screen.findByRole("button", { name: "닫기" }));
    expect(쪽("한").disabled).toBe(true);
    expect(급수().disabled).toBe(true);

    fireEvent.click(within(패널()).getByRole("button", { name: "새 대국" }));
    fireEvent.click(within(확인창()).getByRole("button", { name: "새 대국" }));
    await waitFor(() => expect(쪽("한").disabled).toBe(false));
    expect(급수().disabled).toBe(false);
  });

  it("한을 잡아 엔진이 먼저 둬도 내가 두기 전에는 열려 있고, 초로 바꾸면 판을 처음부터 놓는다(상차림은 그대로)", async () => {
    await start();
    // 기본(마상상마)이 아닌 상차림으로 놓는다. 다시 놓을 때 기본 판으로 돌아가면 이것이 풀린다.
    const 초상차림 = within(패널().querySelector(".setup-row") as HTMLElement);
    fireEvent.click(초상차림.getByRole("button", { name: "상마마상" }));
    expect(칸("02 초 상")).not.toBeNull();

    fireEvent.click(쪽("한"));
    const enginesFirst = await engineReply(1);
    const { from, to } = splitMove(enginesFirst);

    expect(쪽("초").disabled).toBe(false);
    expect(급수().disabled).toBe(false);

    fireEvent.click(쪽("초"));
    // 엔진이 둔 초의 첫 수가 내 수가 되지 않는다. 처음 국면이고 아무것도 잠기지 않았다.
    await waitFor(() => expect(piece(from)).not.toBeNull());
    expect(piece(to)).toBeNull();
    expect(칸("02 초 상")).not.toBeNull();
    expect(칸("03 초 마")).not.toBeNull();
    expect(쪽("한").disabled).toBe(false);
    expect(급수().disabled).toBe(false);
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
  });

  it("내가 둔 뒤 처음까지 물러도 쪽·급수는 잠긴 채다", async () => {
    // 되감은 수도 기보에 남아 있으면 센다. 무르기로 잠금을 푸는 길을 두지 않는다.
    await start();
    drag("c4", "c5");
    await engineReply(1);

    fireEvent.click(screen.getByRole("button", { name: /무르기/ }));
    await waitFor(() => expect(piece("c4")).not.toBeNull());
    expect(piece("c5")).toBeNull();
    expect(쪽("한").disabled).toBe(true);
    expect(급수().disabled).toBe(true);
  });
});

/*
 * 지는 판을 새 대국으로 버리면 전적에서 빠져 점수가 높게 나온다. 그래서 기준 수 이상 둔
 * 판은 기권패로 남긴다. 기준보다 짧은 판은 지금처럼 남기지 않는다 - 급수·쪽을 잘못 골라
 * 다시 시작하는 때다. 경계 양쪽(10수·9수)을 본다.
 */
describe("오래 둔 판을 새 대국으로 버리면 기권패로 남는다", () => {
  const 패널 = () => document.querySelector(".panel.play") as HTMLElement;
  const 기보 = () => JSON.parse(localStorage.getItem("janggi:games") ?? "[]") as ArchivedGame[];

  /**
   * 두던 판을 plies 수까지 둔 모양으로 넣는다. 양쪽 졸·병을 차례로 한 칸씩 앞으로, 열한째
   * 수는 초의 졸을 옆으로. flagged 를 주면 그쪽의 시간패로 끝난 판이다.
   */
  function 두던판(plies: number, id: string, flagged: Side | null = null) {
    const 수: [Square, Square][] = [
      ["a4", "a5"], ["a7", "a6"], ["c4", "c5"], ["c7", "c6"], ["e4", "e5"],
      ["e7", "e6"], ["g4", "g5"], ["g7", "g6"], ["i4", "i5"], ["i7", "i6"],
      ["a5", "b5"],
    ];
    let history: HistoryEntry[] = startHistory(START_FEN);
    for (const [from, to] of 수.slice(0, plies)) {
      history = [...history, nextEntry(history[history.length - 1].fen, from, to)];
    }
    writeStored("game", { id, history, cursor: plies, resigned: null, flagged });
  }

  const 확인창 = () => screen.getByRole("alertdialog");
  const 확인단추 = () => within(확인창()).getByRole("button", { name: "새 대국" });

  function 새대국() {
    fireEvent.click(within(패널()).getByRole("button", { name: "새 대국" }));
    return 확인창();
  }

  it("10수를 둔 판은 확인 창이 미리 말하고, 확인하면 기권패(엔진 쪽 승)로 남는다", async () => {
    expect(RESIGN_ON_ABANDON_PLIES).toBe(10);
    두던판(10, "길게-둔-판"); // 초 차례 = 내 차례
    await start();

    const 창 = 새대국();
    expect(창.textContent).toContain("두던 판은 기권패로 기보 목록에 남습니다.");
    const 확인 = within(창).getByRole("button", { name: "새 대국" });
    // 되돌릴 수 없는 확인이라 기권 확인과 같은 붉은 단추다.
    expect(확인.className).toContain("danger");
    fireEvent.click(확인);

    await waitFor(() => expect(기보()).toHaveLength(1));
    const [판] = 기보();
    expect(판.id).toBe("길게-둔-판");
    expect(판.result).toEqual({ kind: "resign", winner: "han" });
    expect(판.history).toHaveLength(11);
    // 새 판이 놓이고, 결과 창은 뜨지 않고, 판이 끝났다는 측정도 가지 않는다.
    await waitFor(() => expect(piece("a4")).not.toBeNull());
    expect(document.querySelector(".dialog.result")).toBeNull();
    expect(보낸횟수("game_end")).toBe(0);
    expect(보낸횟수("game_start")).toBe(1);
  });

  it("9수를 둔 판은 지금처럼 남지 않는다", async () => {
    writeStored("mySide", "han"); // 9수 뒤는 한 차례 = 내 차례. 엔진이 열째 수를 두지 않게
    두던판(9, "짧게-둔-판");
    await start();

    const 창 = 새대국();
    expect(창.textContent).toContain("두던 판은 사라집니다.");
    fireEvent.click(within(창).getByRole("button", { name: "새 대국" }));

    await waitFor(() => expect(piece("a7")).not.toBeNull());
    await new Promise((r) => setTimeout(r, 100));
    expect(기보()).toHaveLength(0);
  });

  it("10수를 두고 끝난 판은 새 대국을 확인해도 기보 목록의 결과가 그대로다", async () => {
    // 끝난 판은 끝날 때 이미 목록에 들었다. 같은 판 번호로 기권패를 넣으면 그 결과를 덮는다.
    두던판(10, "끝난-판", "cho"); // 초(나)의 시간패
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "닫기" }));
    await waitFor(() => expect(기보()).toHaveLength(1));
    const [끝난판] = 기보();
    expect(끝난판.result).toEqual({ kind: "flag", winner: "han" });

    expect(새대국().textContent).toContain("끝난 판은 기보 목록에서 다시 볼 수 있습니다.");
    fireEvent.click(확인단추());

    await waitFor(() => expect(piece("a4")).not.toBeNull());
    expect(기보()).toEqual([끝난판]);
  });

  /*
   * 확인 창이 열린 동안에도 엔진은 둔다. 창을 연 때와 누른 때의 판단이 다르면 판을 넘기지
   * 않고 바뀐 글로 다시 묻는다(App 의 asking 주석). 초를 잡으면 홀수 수 뒤가 엔진 차례다.
   */
  it("9수에서 연 창이 열린 동안 엔진이 열째 수를 두면, 확인해도 넘기지 않고 기권패로 다시 묻는다", async () => {
    engine().searchMs = 500; // 엔진이 늦게 둔다. 그사이 창을 연다
    두던판(9, "아홉수");
    render(<App />);
    await waitFor(() => expect(engine().searches.length).toBeGreaterThan(0));

    const 창 = 새대국();
    expect(창.textContent).toContain("두던 판은 사라집니다.");
    expect(확인단추().className).not.toContain("danger");
    await engineReply(1);
    // 창의 글은 연 때 그대로다. 사람이 읽은 글과 누르는 단추의 뜻이 같아야 한다.
    expect(확인창().textContent).toContain("두던 판은 사라집니다.");

    // 사람이 누를 때처럼 초점을 단추에 둔다(fireEvent.click 은 초점을 옮기지 않는다).
    확인단추().focus();
    fireEvent.click(확인단추());
    expect(확인창().textContent).toContain(
      "그사이 판이 바뀌었습니다. 두던 판은 기권패로 기보 목록에 남습니다."
    );
    expect(확인단추().className).toContain("danger");
    // 새로 띄운 창이라 초점이 '취소' 에 있다. 이어 누른 엔터로 기권패가 들지 않는다.
    expect(document.activeElement).toBe(within(확인창()).getByRole("button", { name: "취소" }));
    expect(기보()).toHaveLength(0);

    fireEvent.click(확인단추());
    await waitFor(() => expect(기보()).toHaveLength(1));
    const [판] = 기보();
    expect(판.result).toEqual({ kind: "resign", winner: "han" });
    expect(판.history).toHaveLength(11);
  });

  it("기권패로 남는다고 연 창이 열린 동안 판이 끝나면, 확인해도 끝난 판의 결과를 덮지 않는다", async () => {
    // 11수 뒤는 엔진(한) 차례. 엔진의 열두째 수 뒤 국면을 초의 외통으로 꾸민다(장군, 한수쉼뿐).
    engine().searchMs = 500;
    engine().probeAnswer = (ref) =>
      ref.moves.length === 12 ? { checkers: ["e3"], legal: ["e2e2"] } : null;
    두던판(11, "끝날-판");
    render(<App />);
    await waitFor(() => expect(engine().searches.length).toBeGreaterThan(0));

    expect(새대국().textContent).toContain("두던 판은 기권패로 기보 목록에 남습니다.");
    await engineReply(1);
    await waitFor(() => expect(기보()).toHaveLength(1));
    const [끝난판] = 기보();
    expect(끝난판.result).toEqual({ kind: "checkmate", winner: "han" });

    fireEvent.click(확인단추());
    expect(확인창().textContent).toContain(
      "그사이 판이 바뀌었습니다. 끝난 판은 기보 목록에서 다시 볼 수 있습니다."
    );
    fireEvent.click(확인단추());

    await waitFor(() => expect(piece("a4")).not.toBeNull());
    expect(기보()).toEqual([끝난판]);
  });
});

describe("기보 파일 불러오기", () => {
  const recordFile = (name: string) =>
    new File(
      [
        JSON.stringify({
          format: "janggi-board/2",
          startFen: START_FEN,
          variant: "janggi",
          moves: ["c4c5", "c7c6", "e4e5"].map((move) => ({ move, notation: "" })),
          players: { cho: { kind: "human", label: "나" }, han: { kind: "engine", label: "엔진" } },
          result: "unfinished",
        }),
      ],
      name,
      { type: "application/json" }
    );
  const load = (file: File) =>
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
  const cards = () => document.querySelectorAll(".game-card");

  it("규칙에 맞지 않는 수가 있으면 목록에 넣지 않고, 까닭을 버튼 옆에 남긴다", async () => {
    // 화면은 그 수를 둔 판을 그리는데 엔진은 그 수를 받지 않아, 장군·복기가 다른 판을 두고 말한다.
    await start();
    fireEvent.click(screen.getByRole("button", { name: /^기보/ }));

    engine().illegalAt = 2;
    load(recordFile("bad.json"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/3번째 수\(.+\)가 규칙에 맞지 않습니다/);
    expect(cards()).toHaveLength(0);

    engine().illegalAt = null;
    load(recordFile("ok.json"));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(cards()[0].classList.contains("fresh")).toBe(true);
  });
});

describe("같은 수 되풀이(현대 규칙)", () => {
  // 초의 차(a1-a2)와 한의 차(a10-a9)가 두 번씩 오갔다. 다음 a1a2 가 세 번째다.
  const 두번왕복 = ["a1a2", "a10a9", "a2a1", "a9a10", "a1a2", "a10a9", "a2a1", "a9a10"];

  /** 그 수순까지 둔 판과 규칙을 저장해 두고 App 을 띄운다. */
  async function startAt(moves: string[], variant: string, mySide = "cho") {
    const history = startHistory(START_FEN);
    for (const m of moves) {
      const { from, to } = splitMove(m);
      history.push(nextEntry(history[history.length - 1].fen, from, to));
    }
    localStorage.setItem(
      "janggi:game",
      JSON.stringify({ id: "rep-1", history, cursor: moves.length, resigned: null, flagged: null })
    );
    localStorage.setItem("janggi:enginePrefs", JSON.stringify({ threads: 1, hashMb: 16, multiPV: 3, variant }));
    localStorage.setItem("janggi:mySide", JSON.stringify(mySide));
    render(<App />);
    if (mySide === "cho") await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
  }
  const 외침 = () => document.querySelector(".callout-text")?.textContent ?? null;
  const 안내 = () => screen.getAllByRole("status").map((e) => e.textContent).join("");
  const 막힌자리를끌기 = () => drag("a1", "a2");

  it("세 번째 같은 수는 두어지지 않고, 판 위와 화면 읽기로 까닭을 알린다", async () => {
    await startAt(두번왕복, "janggimodern");
    막힌자리를끌기();
    expect(외침()).toBe("반복 금지");
    expect(안내()).toContain("같은 수를 세 번 되풀이할 수 없습니다. 다른 수를 두세요.");
    expect(piece("a1")).not.toBeNull();
    expect(piece("a2")).toBeNull();
  });

  it("눌러서 둘 때도 막히고, 그 자리는 갈 곳으로 찍히지 않는다", async () => {
    await startAt(두번왕복, "janggimodern");
    fireEvent.pointerDown(piece("a1")!, { ...pointOf("a1"), pointerId: 1 });
    fireEvent.pointerUp(document.querySelector("svg.board")!, { ...pointOf("a1"), pointerId: 1 });
    expect(외침()).toBeNull();
    const a2 = document.querySelector('.hit[data-square="a2"]')!;
    expect(a2.classList.contains("active")).toBe(false);
    fireEvent.pointerUp(a2, { ...pointOf("a2"), pointerId: 1 });
    expect(외침()).toBe("반복 금지");
    expect(piece("a1")).not.toBeNull();
  });

  it("다른 수는 그대로 둔다", async () => {
    await startAt(두번왕복, "janggimodern");
    drag("c4", "c5");
    await engineReply(1);
    expect(piece("c5")).not.toBeNull();
    expect(외침()).toBeNull();
  });

  it.each(["janggi", "janggitraditional"])("%s 규칙에서는 막지 않는다", async (variant) => {
    await startAt(두번왕복, variant);
    막힌자리를끌기();
    expect(piece("a2")).not.toBeNull();
    expect(외침()).toBeNull();
    await engineReply(1);
    expect(engine().limits.some((l) => "searchmoves" in l)).toBe(false);
  });

  it("두 번째까지는 현대 규칙에서도 두어진다", async () => {
    await startAt(두번왕복.slice(0, 4), "janggimodern");
    막힌자리를끌기();
    expect(piece("a2")).not.toBeNull();
    await engineReply(1);
    expect(engine().limits.some((l) => "searchmoves" in l)).toBe(false);
  });

  it("되풀이하는 동안 장군을 받은 적이 있으면 막지 않는다", async () => {
    // 초가 4수째 국면에서 수를 둘 때 장군을 받고 있었다.
    engine().probeAnswer = (ref) => (ref.moves.length === 4 ? { checkers: ["e5"] } : null);
    await startAt(두번왕복, "janggimodern");
    막힌자리를끌기();
    expect(piece("a2")).not.toBeNull();
  });

  it("지금 장군을 받고 있으면 막지 않는다", async () => {
    engine().probeAnswer = (ref) => (ref.moves.length === 8 ? { checkers: ["e5"] } : null);
    await startAt(두번왕복, "janggimodern");
    막힌자리를끌기();
    expect(piece("a2")).not.toBeNull();
  });

  it("되풀이를 다 확인하기 전에는 둘 수 없다", async () => {
    engine().holdProbe = (ref) => ref.moves.length === 2;
    const started = startAt(두번왕복, "janggimodern");
    await waitFor(() => expect(engine().heldProbes).toBe(1));
    expect(pickable()).toHaveLength(0);
    act(() => engine().releaseProbes());
    await started;
    막힌자리를끌기();
    expect(외침()).toBe("반복 금지");
  });

  it("무르면 제한이 다시 계산된다", async () => {
    await startAt([...두번왕복, "c4c5", "c7c6"], "janggimodern");
    const 무르기 = () => fireEvent.click(screen.getByRole("button", { name: /무르기/ }));
    무르기();
    await waitFor(() => expect(piece("c4")).not.toBeNull());
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    막힌자리를끌기();
    expect(외침()).toBe("반복 금지");
    expect(piece("a1")).not.toBeNull();

    // 한 번 더 무르면 되풀이 앞이다. 차가 a2 에 있고 돌아가는 수(a2a1)는 막히지 않는다.
    무르기();
    await waitFor(() => expect(piece("a2")).not.toBeNull());
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    drag("a2", "a1");
    expect(piece("a1")).not.toBeNull();
    await engineReply(1);
  });

  it("막힌 수를 빼면 한수쉼뿐이어도 판이 끝나지 않고, 한수쉼을 둘 수 있다", async () => {
    engine().probeAnswer = (ref) => (ref.moves.length === 8 ? { legal: ["a1a2", "e2e2"] } : null);
    await startAt(두번왕복, "janggimodern");
    막힌자리를끌기();
    expect(외침()).toBe("반복 금지");
    expect(document.querySelector(".dialog.result")).toBeNull();
    expect(passButton().disabled).toBe(false);
    fireEvent.click(passButton());
    await waitFor(() => expect(engine().searches.length).toBe(1));
  });

  it("막힌 수밖에 없으면 막지 않는다", async () => {
    engine().probeAnswer = (ref) => (ref.moves.length === 8 ? { legal: ["a1a2"] } : null);
    await startAt(두번왕복, "janggimodern");
    막힌자리를끌기();
    expect(piece("a2")).not.toBeNull();
  });

  describe("엔진 차례", () => {
    it("합법수에서 막힌 수를 뺀 목록으로만, 한 번 찾는다", async () => {
      await startAt(두번왕복, "janggimodern", "han");
      await engineReply(1);
      expect(engine().limits).toHaveLength(1);
      const searchmoves = engine().limits[0].searchmoves!;
      expect(searchmoves).not.toContain("a1a2");
      expect(searchmoves).toContain("a4a5");
      expect(engine().answers[0]).not.toBe("a1a2");
    });

    it("합법수를 받기 전에는 찾기를 시작하지 않는다", async () => {
      // 목록 없이 먼저 찾으면 그 탐색이 막힌 수를 고를 수 있다.
      engine().holdProbe = (ref) => ref.moves.length === 8;
      await startAt(두번왕복, "janggimodern", "han");
      await waitFor(() => expect(engine().heldProbes).toBe(1));
      await new Promise((r) => setTimeout(r, 400)); // 찾기는 국면이 바뀌고 0.18초 뒤에 시작한다
      expect(engine().limits).toHaveLength(0);
      act(() => engine().releaseProbes());
      await engineReply(1);
      expect(engine().limits[0].searchmoves).not.toContain("a1a2");
    });

    it("막지 않는 국면에서는 목록을 걸지 않고 한 번만 찾는다", async () => {
      await startAt(두번왕복.slice(0, 4), "janggimodern", "han");
      await engineReply(1);
      expect(engine().limits).toHaveLength(1);
      expect("searchmoves" in engine().limits[0]).toBe(false);
    });

    it("장군을 받은 적이 있어 막지 않을 때도 목록을 걸지 않는다", async () => {
      engine().probeAnswer = (ref) => (ref.moves.length === 4 ? { checkers: ["e5"] } : null);
      await startAt(두번왕복, "janggimodern", "han");
      await engineReply(1);
      expect("searchmoves" in engine().limits[0]).toBe(false);
    });

    it("엔진이 막힌 수를 내놓아도 두지 않고 다른 수를 둔다", async () => {
      engine().bestAnswer = (ref) => (ref.moves.length === 8 ? "a1a2" : null);
      await startAt(두번왕복, "janggimodern", "han");
      await waitFor(() => expect(pickable().length).toBeGreaterThan(0), { timeout: 3000 });
      expect(piece("a1")).not.toBeNull();
      expect(piece("a2")).toBeNull();
    });
  });

  describe("연습 판(실수한 곳부터 다시)", () => {
    /** 이 수순을 둔 지난 판을 기보 탭에서 열고, mistake 번째 수(나의 큰 실수)를 두기 전부터 다시 둔다. */
    async function 다시둔다(moves: string[], mistake: number, mySide: Side, variant: string) {
      const history = startHistory(START_FEN);
      for (const m of moves) {
        const { from, to } = splitMove(m);
        history.push(nextEntry(history[history.length - 1].fen, from, to));
      }
      const reviewed = moves.map((m, i) =>
        reviewMove({
          index: i + 1,
          mover: i % 2 === 0 ? "cho" : "han",
          before: parseFen(history[i].fen).board,
          after: parseFen(history[i + 1].fen).board,
          played: m,
          best: i + 1 === mistake ? (i % 2 === 0 ? "c4c5" : "c7c6") : m,
          replyPv: [],
          scoreBefore: 0,
          scoreAfter: i + 1 === mistake ? (i % 2 === 0 ? -8 : 8) : 0,
          bestGivesCheck: false,
        })
      );
      const game = {
        id: "reviewed-rep", endedAt: Date.now() - 60_000, mySide, levelId: "k12", levelName: "12급", variant,
        result: { kind: "resign", winner: mySide === "cho" ? "han" : "cho" }, history, reviewed,
      };
      localStorage.setItem("janggi:games", JSON.stringify([game]));
      // 대국 탭은 표준 규칙이다. 연습 판은 그 판을 둔 규칙을 따른다.
      await start();
      fireEvent.click(screen.getByRole("button", { name: /^기보/ }));
      await waitFor(() => expect(document.querySelectorAll(".game-card")).toHaveLength(1));
      fireEvent.click(document.querySelector(".game-card")!);
      await screen.findByRole("button", { name: "다시 복기" });
      for (let i = moves.length; i > mistake; i--) {
        fireEvent.click(screen.getByRole("button", { name: /이전/ }));
      }
      fireEvent.click(await screen.findByRole("button", { name: "이 수 전부터 다시 두기" }));
      await waitFor(() => expect(document.querySelector(".panel.practice")).not.toBeNull());
      await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    }
    const 세번째까지 = [...두번왕복, "a1a2", "a10a9"];

    it("앞 수순의 되풀이를 이어 세어, 그 판에서 둔 세 번째 같은 수도 막는다", async () => {
      await 다시둔다(세번째까지, 9, "cho", "janggimodern");
      막힌자리를끌기();
      expect(외침()).toBe("반복 금지");
      expect(안내()).toContain("같은 수를 세 번 되풀이할 수 없습니다.");
      expect(piece("a1")).not.toBeNull();
      expect(piece("a2")).toBeNull();
    });

    it("표준 규칙으로 둔 판에서는 막지 않는다", async () => {
      await 다시둔다(세번째까지, 9, "cho", "janggi");
      막힌자리를끌기();
      expect(piece("a2")).not.toBeNull();
      expect(외침()).toBeNull();
    });

    it("연습을 시작한 뒤 둔 수로 세 번째가 되는 AI 도 그 수를 빼고 찾는다", async () => {
      // 한(나)의 8번째 수 전부터. 내가 a9a10 을 다시 두면 초(AI)의 a1a2 가 세 번째다.
      await 다시둔다(세번째까지, 8, "han", "janggimodern");
      const 앞 = engine().limits.length;
      drag("a9", "a10");
      await waitFor(() => expect(engine().limits.length).toBe(앞 + 1));
      expect(engine().limits[앞].searchmoves).not.toContain("a1a2");
      expect(engine().limits[앞].searchmoves).toContain("a4a5");
      await waitFor(() => expect(pickable().length).toBeGreaterThan(0), { timeout: 3000 });
      expect(piece("a2")).toBeNull();
    });

    it("처음부터 다시 두면 제한이 다시 계산된다", async () => {
      await 다시둔다(세번째까지, 9, "cho", "janggimodern");
      drag("c4", "c5");
      await engineReply(1);
      await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
      // 그 사이에 다른 수를 두어 되풀이가 끊겼다.
      fireEvent.click(screen.getByRole("button", { name: "처음부터 다시" }));
      await waitFor(() => expect(piece("c4")).not.toBeNull());
      await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
      막힌자리를끌기();
      expect(외침()).toBe("반복 금지");
    });
  });

  it("분석판에서는 현대 규칙이어도 막지 않는다", async () => {
    await startAt(두번왕복, "janggimodern");
    fireEvent.click(screen.getAllByRole("button", { name: "분석판" })[0]);
    const 두어보기 = screen.getByRole("button", { name: "두어 보기" }) as HTMLButtonElement;
    await waitFor(() => expect(두어보기.disabled).toBe(false));
    fireEvent.click(두어보기);
    for (const m of [...두번왕복, "a1a2"]) {
      const { from, to } = splitMove(m);
      await waitFor(() => expect(piece(from)!.classList.contains("fixed")).toBe(false));
      drag(from, to);
      await waitFor(() => expect(piece(to)).not.toBeNull());
    }
    expect(piece("a1")).toBeNull();
    expect(외침()).toBeNull();
  }, 15_000);
});

describe("깔때기 숫자", () => {
  /** 두던 판 하나. 수를 한 개 둔 상태로 저장돼 있다. */
  const 두던판 = JSON.stringify({
    id: "saved-1",
    history: [
      { fen: START_FEN, move: null, notation: "시작", mover: null, score: null },
      {
        fen: "rnba1abnr/4k4/1c5c1/p1p1p1p1p/9/2P6/P1P1P1P1P/1C5C1/4K4/RNBA1ABNR b - - 0 1",
        move: "c4c5",
        notation: "73졸63",
        mover: "cho",
        score: null,
      },
    ],
    cursor: 1,
    resigned: null,
    flagged: null,
  });

  it("두던 판을 들고 들어온 것만으로는 first_move 를 보내지 않는다", async () => {
    /*
     * 복구하면 쪽이 뜨는 순간 이미 `playHistory.length > 1` 이라, 그걸 '수를 뒀다' 로
     * 세면 **사람이 아무것도 안 했는데 찍힌다.**
     *
     * 2026-10-12 에 실서버에서 실제로 그랬다. 엔진은 1102ms 에 떴는데 첫 수가 126ms 로
     * 찍혀 있었다 - 엔진이 뜨기 전에 둘 수는 없으니 사람이 만든 줄이 아니었다.
     * 하필 그 칸이 깔때기에서 제일 크게 깎일 자리라 **부풀면 전체를 못 믿는다.**
     */
    localStorage.setItem("janggi:game", 두던판);
    await start();
    expect(보낸횟수("first_move")).toBe(0);
  });

  it("새로 들어와 한 수 두면 그때 first_move 를 한 번만 보낸다", async () => {
    // 위 고침이 정상까지 막아 버리면 깔때기의 가운데 칸이 영영 0이 된다.
    await start();
    expect(보낸횟수("first_move")).toBe(0);

    drag("c4", "c5");
    await waitFor(() => expect(보낸횟수("first_move")).toBe(1));

    // 엔진이 받아 두어도 한 판에 한 번이다.
    await engineReply(1);
    expect(보낸횟수("first_move")).toBe(1);
  });
});

// --- 분석판 ------------------------------------------------------------------

/*
 * 분석판은 메뉴 화면이지만 엔진을 쓴다. 엔진은 하나라 App 이 대국과 나눠 쓴다
 * (hooks/useAnalysisBoard 머리 주석). 여기서는 다섯을 본다.
 *   - 잘못된 국면은 엔진에 묻지 않는다(엔진은 궁 없는 판에도, 궁을 잡는 수에도 답한다)
 *   - 분석판을 오가도 대국 탭의 판·시계·엔진 설정이 그대로다
 *   - 분석판 규칙은 고르기 전에는 대국 탭 규칙을 따라간다
 *   - 규칙만 바꿔도 같은 국면의 합법수를 다시 묻는다
 *   - 늦게 온 분석 결과가 바뀐 국면에 서지 않는다
 */
describe("분석판", () => {
  const 메뉴 = (name: string) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
  const 단추 = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
  /** 만들기에서 빈 자리를 누른다. */
  const 빈자리 = (square: string) =>
    fireEvent.pointerUp(document.querySelector(`.hit[data-square="${square}"]`)!);
  /** 만들기에서 기물이 있는 자리를 누른다(기물을 집지 않는 도구일 때). */
  const 기물자리 = (square: string) => {
    fireEvent.pointerDown(piece(square)!, { ...pointOf(square), pointerId: 1 });
    fireEvent.pointerUp(document.querySelector("svg.board")!, { ...pointOf(square), pointerId: 1 });
  };
  const 고칠것 = () => document.querySelector(".analysis-problems")?.textContent ?? "";
  const 추천수 = () => document.querySelectorAll(".analysis-lines li");
  const 화살표 = () => document.querySelector("svg.board line.best-arrow");
  /** 판(첫 단)만 보고 만든 국면의 열쇠. 분석판의 시작 국면은 toFen 으로 만든다. */
  const 물은국면 = (board: string) => engine().probes.filter((k) => k.startsWith(board + " "));
  const 시계들 = () => Array.from(document.querySelectorAll(".player-clock b")).map((b) => b.textContent);
  const 자리들 = () =>
    Array.from(document.querySelectorAll("[data-piece]"))
      .map((g) => g.getAttribute("data-piece"))
      .sort()
      .join(",");

  it("잘못된 국면은 엔진에 묻지 않고 까닭을 보인다. 고치면 그때 묻는다", async () => {
    await start();
    메뉴("분석판");
    fireEvent.click(단추("빈 판"));
    expect(고칠것()).toContain("초의 궁이 없습니다.");
    expect(고칠것()).toContain("한의 궁이 없습니다.");
    expect(단추("두어 보기").disabled).toBe(true);

    // 놓을 때 막는 것: 궁성 밖의 궁은 놓이지 않고 그 자리에서 까닭을 말한다.
    fireEvent.click(단추("궁"));
    빈자리("e5");
    expect(piece("e5")).toBeNull();
    expect(screen.getByText("궁은 궁성 안에만 놓을 수 있습니다.")).toBeTruthy();

    // 초 차례인데 초의 차가 한의 궁을 겨눈다. 엔진은 여기서 궁을 잡는 수를 내놓는다.
    빈자리("d2");
    fireEvent.click(단추("한 기물"));
    fireEvent.click(단추("궁"));
    빈자리("e10");
    fireEvent.click(단추("초 기물"));
    fireEvent.click(단추("차"));
    빈자리("e1");
    expect(piece("e1")).not.toBeNull();
    expect(고칠것()).toContain("초 차례인데 한의 궁이 장군을 받고 있습니다.");

    // 엔진이 묻는 데 0.06초, 탐색에 0.18초를 기다린다. 그보다 넉넉히 기다려도 묻지 않는다.
    await new Promise((r) => setTimeout(r, 400));
    expect(물은국면("9/9/9/9/9/9/9/9/9/9")).toHaveLength(0);
    expect(물은국면("4k4/9/9/9/9/9/9/9/3K5/4R4")).toHaveLength(0);
    expect(engine().searches.filter((k) => k.startsWith("4k4/9/9/9/9/9/9/9/3K5/4R4 "))).toHaveLength(0);

    // 둘 차례를 한으로 바꾸면 맞는 국면이 되어 그때 묻는다.
    fireEvent.click(within(screen.getByRole("group", { name: "둘 차례" })).getByRole("button", { name: "한" }));
    expect(고칠것()).toBe("");
    await waitFor(() => expect(물은국면("4k4/9/9/9/9/9/9/9/3K5/4R4")).not.toHaveLength(0));
    expect(단추("두어 보기").disabled).toBe(false);
  });

  it("분석판을 오가도 대국 탭의 판·시계·엔진 설정이 그대로이고, 엔진 차례였으면 돌아와서 둔다", async () => {
    await start();
    drag("c4", "c5");
    await engineReply(1);
    expect(engine().getOptions()).toMatchObject({ multiPV: 1, variant: "janggi", skill: 20 });

    // 엔진이 생각하는 동안(0.6초) 분석판으로 간다.
    engine().searchMs = 600;
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    const 앞탐색 = engine().searches.length;
    drag("g4", "g5");
    await waitFor(() => expect(engine().searches.length).toBeGreaterThan(앞탐색));
    const 떠날때시계 = 시계들();
    const 떠날때판 = 자리들();
    메뉴("분석판");
    await waitFor(() => expect(engine().getOptions()).toMatchObject({ multiPV: 3, skill: 20 }));

    // 분석판의 규칙을 바꾸면 그 규칙이 걸린다.
    fireEvent.click(screen.getByRole("combobox", { name: /규칙/ }));
    fireEvent.click(screen.getByRole("option", { name: /현대/ }));
    await waitFor(() => expect(engine().getOptions().variant).toBe("janggimodern"));

    // 엔진은 분석판에 있는 동안 대국 판에 두지 않는다(엔진 차례의 탐색이 끊긴다). 분석판의 탐색은
    // 답을 내지만 그것은 분석판 국면의 것이라 대국 판에 서지 않는다 - 판은 아래에서 본다.
    await new Promise((r) => setTimeout(r, 1500));

    메뉴("대국");
    // 돌아오면 대국 설정(MultiPV 1·대국 규칙·급수 실력)이 걸리고, 판과 시계는 떠날 때 그대로다.
    await waitFor(() => expect(engine().getOptions()).toMatchObject({ multiPV: 1, variant: "janggi", skill: -7 }));
    expect(piece("c5")).not.toBeNull();
    expect(piece("g5")).not.toBeNull();
    expect(시계들()).toEqual(떠날때시계);

    // 엔진이 이어서 둔다 - 판의 기물 자리가 떠날 때와 달라진다. 분석판의 탐색도 가짜 엔진의 답(answers)을
    // 남기므로 그 수로 세지 않고 판으로 본다.
    expect(자리들()).toBe(떠날때판);
    await waitFor(() => expect(자리들()).not.toBe(떠날때판), { timeout: 3000 });
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    expect(engine().getOptions()).toMatchObject({ multiPV: 1, variant: "janggi", skill: 20 });
    // 엔진 생각(0.6초)과 분석판에서 기다리는 1.5초가 들어 있어 평소 4.5초쯤 걸린다. 기본 제한
    // 5초로는 기계가 바쁠 때 넘친다.
  }, 15_000);

  it("국면은 그대로 두고 규칙만 바꿔도 합법수를 새 규칙으로 다시 묻는다", async () => {
    // 합법수는 규칙마다 다를 수 있다(빅장, 같은 수 되풀이). 그런데 useAnalysis 는 국면 열쇠가
    // 바뀔 때만 다시 묻고, 국면 열쇠에는 규칙이 없다. 분석판 훅이 규칙을 바꾼 그림에서 엔진을
    // 한 번 빼서 다시 묻게 한다 - 그 장치가 빠지면 이 시험이 실패한다.
    await start();
    메뉴("분석판");
    await waitFor(() => expect(추천수()).toHaveLength(3));
    const 처음차림 = engine().probes[engine().probes.length - 1];
    const 물은수 = () => engine().probes.filter((k) => k === 처음차림).length;
    const 앞 = 물은수();

    fireEvent.click(screen.getByRole("combobox", { name: /규칙/ }));
    fireEvent.click(screen.getByRole("option", { name: /현대/ }));
    await waitFor(() => expect(물은수()).toBe(앞 + 1));
    expect(engine().getOptions().variant).toBe("janggimodern");
    expect(engine().probes[engine().probes.length - 1]).toBe(처음차림);
  });

  it("분석판 규칙은 고르기 전에는 대국 탭 규칙을 따라가고, 고른 뒤에는 따로 둔다", async () => {
    const 규칙칸 = (scope: HTMLElement) => within(scope).getByRole("combobox", { name: /규칙/ });
    const 규칙고르기 = (scope: HTMLElement, name: RegExp) => {
      fireEvent.click(규칙칸(scope));
      fireEvent.click(screen.getByRole("option", { name }));
    };
    const 대국패널 = () => document.querySelector(".panel.play") as HTMLElement;
    await start();

    // 분석판을 한 번 열기만 하고(규칙을 고르지 않고) 대국 탭으로 돌아간다. 처음 열 때 대국 규칙을
    // 한 번 받아 굳히는 길이면, 아래에서 대국 규칙을 바꿔도 분석판이 표준에 남아 실패한다.
    메뉴("분석판");
    expect(규칙칸(document.body).textContent).toContain("표준");
    await waitFor(() => expect(engine().getOptions()).toMatchObject({ multiPV: 3, variant: "janggi" }));
    메뉴("대국");

    // 대국 탭에서 규칙을 바꾸고(첫 수 전) 분석판을 다시 연다.
    규칙고르기(대국패널(), /현대/);
    await waitFor(() => expect(engine().getOptions().variant).toBe("janggimodern"));
    메뉴("분석판");
    expect(규칙칸(document.body).textContent).toContain("현대");
    await waitFor(() => expect(engine().getOptions()).toMatchObject({ multiPV: 3, variant: "janggimodern" }));

    // 분석판에서 고르면, 그 뒤로 대국 탭 규칙을 바꿔도 분석판은 고른 규칙 그대로다.
    규칙고르기(document.body, /전통/);
    await waitFor(() => expect(engine().getOptions().variant).toBe("janggitraditional"));
    메뉴("대국");
    규칙고르기(대국패널(), /표준/);
    await waitFor(() => expect(engine().getOptions()).toMatchObject({ multiPV: 1, variant: "janggi" }));
    메뉴("분석판");
    expect(규칙칸(document.body).textContent).toContain("전통");
    await waitFor(() => expect(engine().getOptions()).toMatchObject({ multiPV: 3, variant: "janggitraditional" }));
  });

  it("늦게 온 분석 결과는 바뀐 국면에 서지 않는다", async () => {
    await start();
    engine().holdSearch = true;
    메뉴("분석판");
    // 처음 차림을 읽기 시작한다(답은 붙잡혀 있다).
    await waitFor(() => expect(engine().heldSearches).toBe(1));

    // 졸 하나를 빼서 국면을 바꾼 뒤, 앞 국면의 답을 푼다.
    fireEvent.click(단추("빼기"));
    기물자리("a4");
    expect(piece("a4")).toBeNull();
    act(() => engine().releaseSearches());

    expect(추천수()).toHaveLength(0);
    expect(화살표()).toBeNull();

    // 새 국면의 답은 선다. 1번 수는 가짜 엔진이 그 국면의 합법수 앞에서 고른 것이다.
    await waitFor(() => expect(추천수()).toHaveLength(3));
    expect(화살표()).not.toBeNull();
    const 새국면 = engine().searches[engine().searches.length - 1];
    expect(새국면.startsWith("rnba1abnr/4k4/1c5c1/p1p1p1p1p/9/9/2P1P1P1P/")).toBe(true);
  });
});

describe("끝내기", () => {
  const 메뉴 = (name: string) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
  const 시계들 = () => Array.from(document.querySelectorAll(".player-clock b")).map((b) => b.textContent);
  const 자리들 = () =>
    Array.from(document.querySelectorAll("[data-piece]"))
      .map((g) => g.getAttribute("data-piece"))
      .sort()
      .join(",");
  const 국면열기 = (p: EndgamePosition) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${numberOf(p)}번 `) }));
  const 깬기록 = () => JSON.parse(localStorage.getItem("janggi:endgame-cleared") ?? "null");

  /** 시작 국면에서 내 기물(궁 말고) 하나가 한 칸 옮겨 갈 수 있는 빈 자리. 가짜 엔진의 합법수다. */
  function 내수(fen: string): { from: string; to: string } {
    const pos = parseFen(fen);
    const files = "abcdefghi";
    for (const [sq, ch] of Object.entries(pos.board)) {
      if (sideOf(ch) !== pos.turn || ch.toLowerCase() === "k") continue;
      const f = files.indexOf(sq[0]);
      const r = Number(sq.slice(1));
      for (const [df, dr] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const to = files[f + df] && r + dr >= 1 && r + dr <= 10 ? files[f + df] + (r + dr) : null;
        if (to && !pos.board[to]) return { from: sq, to };
      }
    }
    throw new Error("둘 수가 없는 국면: " + fen);
  }

  /** 열린 국면에서 내 수를 하나 둔다(합법수가 와서 기물을 집을 수 있을 때까지 기다린 뒤). 수를 주지 않으면 시작 국면의 내수. */
  async function 내가둠(p: EndgamePosition, move = 내수(p.fen)) {
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    const { from, to } = move;
    drag(from, to);
    await waitFor(() => expect(piece(to)).not.toBeNull());
  }

  /** 내 첫 수 뒤 국면을 외통으로 만든다(AI 가 둘 수 없고 장군을 받음). */
  const 첫수뒤외통 = () => {
    engine().probeAnswer = (ref) => (ref.moves.length === 1 ? { legal: [], checkers: ["a1"] } : null);
  };

  const 첫국면 = () => positionsOf("endgame")[0];

  it("끝내기를 오가도 대국 탭의 판·시계·엔진 설정이 그대로이고, 엔진 차례였으면 돌아와서 둔다", async () => {
    await start();
    drag("c4", "c5");
    await engineReply(1);

    // 엔진이 생각하는 동안(0.6초) 끝내기로 간다.
    engine().searchMs = 600;
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    const 앞탐색 = engine().searches.length;
    drag("g4", "g5");
    await waitFor(() => expect(engine().searches.length).toBeGreaterThan(앞탐색));
    const 떠날때시계 = 시계들();
    const 떠날때판 = 자리들();
    메뉴("끝내기");
    // 끝내기에 있는 동안은 그 국면의 규칙(현대)과 가장 센 실력이다.
    await waitFor(() => expect(engine().getOptions()).toMatchObject({ multiPV: 1, variant: "janggimodern", skill: 20 }));

    // 한 판 둔다: 내가 두면 AI 가 응수한다.
    engine().searchMs = 0;
    국면열기(첫국면());
    const 앞답 = engine().answers.length;
    await 내가둠(첫국면());
    await waitFor(() => expect(engine().answers.length).toBeGreaterThan(앞답), { timeout: 3000 });
    await waitFor(() => expect(screen.getByText("내 차례")).toBeTruthy(), { timeout: 3000 });
    expect(engine().getOptions()).toMatchObject({ variant: "janggimodern", skill: 20 });

    메뉴("대국");
    await waitFor(() => expect(engine().getOptions()).toMatchObject({ multiPV: 1, variant: "janggi", skill: -7 }));
    expect(piece("c5")).not.toBeNull();
    expect(piece("g5")).not.toBeNull();
    expect(시계들()).toEqual(떠날때시계);
    expect(자리들()).toBe(떠날때판);
    // 엔진이 이어서 둔다 - 판의 기물 자리가 떠날 때와 달라진다.
    await waitFor(() => expect(자리들()).not.toBe(떠날때판), { timeout: 3000 });
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    expect(engine().getOptions()).toMatchObject({ multiPV: 1, variant: "janggi", skill: 20 });
  }, 15_000);

  it("이룬 판은 깬 국면으로 남고 기보 목록·결과 창·측정에는 가지 않으며, 두다가 다른 메뉴에 갔다 오면 목록이다", async () => {
    await start();
    const 앞기보 = localStorage.getItem("janggi:games");
    메뉴("끝내기");
    expect(screen.getByText(/0개 깸/)).toBeTruthy();
    국면열기(첫국면());
    첫수뒤외통();
    await 내가둠(첫국면());

    await waitFor(() => expect(screen.getByText("목표를 이뤘습니다.")).toBeTruthy());
    expect(screen.getByText("외통입니다. 1수 만에 이겼습니다.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("janggi:games")).toBe(앞기보);
    expect(보낸횟수("game_end") + 보낸횟수("first_move") + 보낸횟수("game_start")).toBe(0);
    expect(깬기록()).toEqual({ cleared: [첫국면().id] });

    // 목록으로 돌아가면 깬 표시가 선다.
    fireEvent.click(screen.getByRole("button", { name: "목록으로" }));
    expect(screen.getByRole("button", { name: new RegExp(`^1번 .*, 깸$`) })).toBeTruthy();
    expect(screen.getByText(/1개 깸/)).toBeTruthy();

    // 두는 중에 다른 메뉴에 갔다 오면 목록이다(두던 국면은 끝난다).
    국면열기(positionsOf("endgame")[1]);
    expect(screen.getByRole("button", { name: "목록으로" })).toBeTruthy();
    메뉴("대국");
    메뉴("끝내기");
    expect(screen.getByRole("heading", { level: 2, name: "끝내기" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "목록으로" })).toBeNull();
    expect(screen.getByRole("button", { name: /^2번 / })).toBeTruthy();
  });

  it("무르기를 쓴 판은 이뤄도 깬 국면으로 남기지 않는다", async () => {
    // 둘째 국면을 쓴다. 첫 국면에서는 가짜 엔진의 AI 가 궁을 궁성 밖으로 옮겨, 그 뒤 국면이 틀린 국면이 된다.
    const 국면 = positionsOf("endgame")[1];
    await start();
    메뉴("끝내기");
    국면열기(국면);
    const 시작자리 = Object.keys(parseFen(국면.fen).board).sort().join(",");
    const 첫수 = 내수(국면.fen);
    const 앞답 = engine().answers.length;
    await 내가둠(국면);
    await waitFor(() => expect(engine().answers.length).toBeGreaterThan(앞답), { timeout: 3000 });
    await waitFor(() => expect(screen.getByText("내 차례")).toBeTruthy(), { timeout: 3000 });

    // 무르기로 시작 국면까지 되감고, [끝으로]로 같은 자리에 돌아온다. 되짚은 자리에서 두지 않으므로 이 판에
    // 남는 것은 무르기를 쓴 것 하나다.
    fireEvent.click(screen.getByRole("button", { name: "무르기" }));
    expect(자리들()).toBe(시작자리);
    fireEvent.click(screen.getByRole("button", { name: "끝으로" }));
    expect(자리들()).not.toBe(시작자리);

    // 내 둘째 수(첫 수를 되돌리는 수) 뒤 국면을 외통으로 만든다.
    engine().probeAnswer = (ref) => (ref.moves.length === 3 ? { legal: [], checkers: ["a1"] } : null);
    await 내가둠(국면, { from: 첫수.to, to: 첫수.from });
    await waitFor(() => expect(screen.getByText("목표를 이뤘습니다.")).toBeTruthy());
    expect(screen.getByText("외통입니다. 2수 만에 이겼습니다.")).toBeTruthy();
    expect(screen.getByText("힌트나 무르기를 써서 깬 국면으로 남기지 않습니다.")).toBeTruthy();
    expect(깬기록()).toBeNull();
  });

  it("[처음으로]로 되짚은 자리에서 두면 무르기를 쓴 것과 같아, 이뤄도 깬 국면으로 남기지 않는다", async () => {
    // 무르기 시험과 같은 까닭으로 둘째 국면을 쓴다. 되짚기는 무르기 버튼이 아니라 [처음으로]다 - 무르기를 누르면
    // 그것만으로 남기지 않게 되어, 되짚은 자리에서 둔 것을 따로 볼 수 없다.
    const 국면 = positionsOf("endgame")[1];
    await start();
    메뉴("끝내기");
    국면열기(국면);
    const 시작자리 = Object.keys(parseFen(국면.fen).board).sort().join(",");
    const 앞답 = engine().answers.length;
    await 내가둠(국면);
    await waitFor(() => expect(engine().answers.length).toBeGreaterThan(앞답), { timeout: 3000 });
    await waitFor(() => expect(screen.getByText("내 차례")).toBeTruthy(), { timeout: 3000 });

    fireEvent.click(screen.getByRole("button", { name: "처음으로" }));
    expect(자리들()).toBe(시작자리);

    // 시작 국면에서 같은 첫 수를 다시 둔다. 이번에는 그 뒤 국면을 외통으로 만든다.
    engine().probeAnswer = (ref) => (ref.moves.length === 1 ? { legal: [], checkers: ["a1"] } : null);
    await 내가둠(국면);
    await waitFor(() => expect(screen.getByText("목표를 이뤘습니다.")).toBeTruthy());
    expect(screen.getByText("힌트나 무르기를 써서 깬 국면으로 남기지 않습니다.")).toBeTruthy();
    expect(깬기록()).toBeNull();
  });

  it("힌트를 쓴 판은 이뤄도 깬 국면으로 남기지 않는다", async () => {
    await start();
    메뉴("끝내기");
    국면열기(첫국면());
    await waitFor(() => expect(hintButton().disabled).toBe(false));
    fireEvent.click(hintButton());
    await waitFor(() => expect(screen.getByText(/^AI의 수 /)).toBeTruthy());
    첫수뒤외통();
    await 내가둠(첫국면());

    await waitFor(() => expect(screen.getByText("목표를 이뤘습니다.")).toBeTruthy());
    expect(screen.getByText("힌트나 무르기를 써서 깬 국면으로 남기지 않습니다.")).toBeTruthy();
    expect(깬기록()).toBeNull();

    // 다시 하기는 시작 국면으로 돌린다. 이번에는 아무것도 쓰지 않고 이룬다.
    fireEvent.click(screen.getByRole("button", { name: "다시 하기" }));
    expect(자리들()).toBe(Object.keys(parseFen(첫국면().fen).board).sort().join(","));
    await 내가둠(첫국면());
    await waitFor(() => expect(screen.getByText("목표를 이뤘습니다.")).toBeTruthy());
    expect(깬기록()).toEqual({ cleared: [첫국면().id] });
  });

  it("내 수 뒤 판정 답을 받기 전에는 AI가 생각 중이라고 적지 않는다", async () => {
    await start();
    메뉴("끝내기");
    국면열기(첫국면());
    // AI 의 탐색 답은 늦게 오게 둔다. 판정 답을 붙잡은 동안 AI 가 두지 않게.
    engine().searchMs = 5000;
    engine().holdProbe = (ref) => ref.moves.length === 1;

    // 외통을 거는 수: 판정 답 전에는 "AI 차례" 이고, 답이 오면 생각 중을 거치지 않고 결과가 선다.
    첫수뒤외통();
    await 내가둠(첫국면());
    expect(screen.getByText("AI 차례")).toBeTruthy();
    expect(screen.queryByText("AI가 생각 중…")).toBeNull();
    engine().holdProbe = null;
    await act(async () => engine().releaseProbes());
    await waitFor(() => expect(screen.getByText("목표를 이뤘습니다.")).toBeTruthy());
    expect(screen.queryByText("AI가 생각 중…")).toBeNull();

    // 외통이 아닌 수: 판정 답 전에는 "AI 차례", 답이 오면 "AI가 생각 중…".
    fireEvent.click(screen.getByRole("button", { name: "다시 하기" }));
    engine().probeAnswer = null;
    engine().holdProbe = (ref) => ref.moves.length === 1;
    await 내가둠(첫국면());
    expect(screen.getByText("AI 차례")).toBeTruthy();
    expect(screen.queryByText("AI가 생각 중…")).toBeNull();
    engine().holdProbe = null;
    await act(async () => engine().releaseProbes());
    await waitFor(() => expect(screen.getByText("AI가 생각 중…")).toBeTruthy());
  });

  describe("같은 수 되풀이(현대 규칙)", () => {
    // 끝내기 4번. 나(한)는 차 둘(d7·f5)과 궁, AI(초)는 상(a4)·사 둘·궁이다. 상은 궁·사가 아니라 되풀이를 막는다.
    const 국면 = () => positionsOf("endgame")[3];
    const 안내글 = "같은 수를 세 번 되풀이할 수 없습니다. 다른 수를 두세요.";
    /** AI 는 상을 a4↔a5 로 오간다. 그 쪽의 다섯째 수(수 9개 뒤)가 세 번째 같은 수 a4a5 다. */
    const 상이오감 = () => {
      engine().bestAnswer = (ref) => {
        const n = ref.moves.length;
        return n === 1 || n === 5 || n === 9 ? "a4a5" : n === 3 || n === 7 ? "a5a4" : null;
      };
    };
    async function 차례로둠(moves: string[]) {
      for (const m of moves) {
        await waitFor(() => expect(screen.getByText("내 차례")).toBeTruthy(), { timeout: 3000 });
        await 내가둠(국면(), splitMove(m));
      }
      await waitFor(() => expect(screen.getByText("내 차례")).toBeTruthy(), { timeout: 3000 });
    }

    it("내 세 번째 같은 수는 두어지지 않고 상태 줄에 까닭이 서며, 다른 수를 두면 안내가 사라진다", async () => {
      expect(parseFen(국면().fen).board).toMatchObject({ d7: "r", a4: "B" });
      상이오감();
      await start();
      메뉴("끝내기");
      국면열기(국면());
      await 차례로둠(["d7d6", "d6d7", "d7d6", "d6d7"]);

      // 되풀이 후보가 있으면 지난 국면의 장군까지 엔진에 물은 뒤에 기물을 집을 수 있다.
      await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
      drag("d7", "d6");
      expect(piece("d7")).not.toBeNull();
      expect(piece("d6")).toBeNull();
      expect(screen.getByText(안내글)).toBeTruthy();

      drag("d7", "d8");
      await waitFor(() => expect(piece("d8")).not.toBeNull());
      expect(screen.queryByText(안내글)).toBeNull();
    }, 15_000);

    it("AI 는 막힌 수를 빼고 찾고, 엔진이 막힌 수를 내놓아도 두지 않는다", async () => {
      상이오감();
      await start();
      메뉴("끝내기");
      국면열기(국면());
      // 내 수는 되풀이하지 않는다.
      await 차례로둠(["d7d6", "d6d5", "d5d4", "d4d3", "f5f6"]);

      const 마지막 = engine().limits[engine().limits.length - 1];
      expect(마지막.searchmoves).toBeDefined();
      expect(마지막.searchmoves).not.toContain("a4a5");
      // 엔진(bestAnswer)은 a4a5 를 냈지만 AI 는 둘 수 있는 첫 수(가짜 엔진에서는 a4a3)를 두었고, 내 차례다.
      expect(piece("a5")).toBeNull();
      expect(piece("a3")).not.toBeNull();
    }, 15_000);
  });

  it("다른 탭이 남긴 기록을 지우지 않고, 깨진 기록이면 빈 기록으로 시작한다", async () => {
    localStorage.setItem("janggi:endgame-cleared", "[1,2]");
    await start();
    메뉴("끝내기");
    expect(screen.getByText(/0개 깸/)).toBeTruthy();

    // 이 탭이 띄운 뒤 다른 탭이 둘째 국면을 깼다. storage 이벤트로 표시가 맞춰진다.
    const 둘째 = positionsOf("endgame")[1];
    localStorage.setItem("janggi:endgame-cleared", JSON.stringify({ cleared: [둘째.id] }));
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "janggi:endgame-cleared" }));
    });
    expect(screen.getByText(/1개 깸/)).toBeTruthy();

    // 다른 탭이 또 남겼는데 이벤트가 아직 오지 않았다(이벤트는 늦게 올 수 있다). 이 탭이 첫 국면을
    // 깨면 쓰기 직전에 다시 읽어 합쳐 쓴다 - 다른 탭의 기록이 남는다. 데이터에 없는 id 도 지우지 않는다.
    localStorage.setItem("janggi:endgame-cleared", JSON.stringify({ cleared: [둘째.id, "다른탭-국면"] }));
    국면열기(첫국면());
    첫수뒤외통();
    await 내가둠(첫국면());
    await waitFor(() => expect(screen.getByText("목표를 이뤘습니다.")).toBeTruthy());
    expect(깬기록()).toEqual({ cleared: [둘째.id, "다른탭-국면", 첫국면().id] });
  });
});

describe("코치 대국", () => {
  // 가짜 엔진은 하나뿐이라 시험이 실패해도 analyze 를 엿보던 것을 되돌린다.
  afterEach(() => vi.restoreAllMocks());
  const 메뉴 = (name: string) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
  /** 초 승률이 p 가 되는 점수(review.ts 의 winChance 를 거꾸로). */
  const scoreFor = (p: number) => Math.log(p / (1 - p)) / 0.18;

  it("큰 실수면 AI 가 두지 않고 멈추고, [그대로 두기]를 누르면 고른 급수로 둔다. 내 수는 실력 20 으로 잰다", async () => {
    // 시작 국면은 초 60%, a4a5 를 둔 뒤는 35%(25%p, 큰 실수).
    engine().onceScore = (ref) =>
      ref.moves.length === 0 ? { score: scoreFor(0.6) } : ref.moves.join() === "a4a5" ? { score: scoreFor(0.35) } : null;
    // AI 탐색을 시작할 때 엔진에 걸린 실력을 적는다.
    const 탐색실력: number[] = [];
    const analyze = engine().analyze.bind(engine());
    vi.spyOn(engine(), "analyze").mockImplementation((ref, limits, onUpdate) => {
      탐색실력.push(engine().getOptions().skill);
      analyze(ref, limits, onUpdate);
    });

    await start();
    메뉴("코치 대국");
    fireEvent.click(screen.getByRole("combobox", { name: /상대 급수/ }));
    fireEvent.click(screen.getByRole("option", { name: /^18급/ }));
    fireEvent.click(screen.getByRole("button", { name: "초로 두기" }));
    await waitFor(() => expect(pickable().length).toBeGreaterThan(0));
    await waitFor(() => expect(engine().onceCalls.length).toBe(1));

    drag("a4", "a5");
    await waitFor(() => expect(screen.getByRole("button", { name: "다시 두기" })).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByRole("button", { name: "그대로 두기" })).toBeTruthy();
    expect(screen.getByText("큰 실수입니다.")).toBeTruthy();
    await act(() => new Promise((r) => setTimeout(r, 800)));
    expect(engine().answers).toHaveLength(0);
    expect(탐색실력).toHaveLength(0);
    expect(engine().onceCalls.length).toBeGreaterThanOrEqual(2);
    expect(engine().onceCalls.every((c) => c.skill === 20)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "그대로 두기" }));
    await engineReply(1);
    expect(탐색실력.length).toBeGreaterThan(0);
    expect(탐색실력.every((s) => s === -20)).toBe(true);
    // AI 가 두고 내 차례가 되면 다시 가장 센 실력이다.
    await waitFor(() => expect(engine().getOptions().skill).toBe(20));
  }, 15_000);
});
