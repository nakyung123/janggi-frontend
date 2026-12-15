// 코치 대국 - 어느 등급에서 멈추는지와 판 요약 세기
//
// 큰 실수에서만 멈춘다(사용자가 정함, 2026-12-15). 아쉬운 수에도 멈추면 흐름이 자꾸 끊긴다.
// 판 요약은 다시 둬서 고친 큰 실수를 "고친 큰 실수" 로 따로 센다. 고쳤는데 큰 실수로 남으면
// 고친 보람이 없고, 아예 빼면 실수한 일이 사라진다.

import { describe, expect, it } from "vitest";
import { stopOf, tallyOf } from "./coach";
import type { CoachMark } from "./coach";

describe("멈출지", () => {
  it("큰 실수만 멈춘다", () => {
    expect(stopOf("blunder")).toBe("pause");
  });

  it("최선수·좋은 수·아쉬운 수는 멈추지 않는다", () => {
    expect(stopOf("best")).toBe("go");
    expect(stopOf("good")).toBe("go");
    expect(stopOf("inaccuracy")).toBe("go");
  });
});

describe("판 요약", () => {
  it("남은 수는 등급별로, 물린 큰 실수는 고친 큰 실수로 센다", () => {
    const marks: CoachMark[] = [
      { ply: 1, grade: "blunder", kept: false },
      { ply: 1, grade: "good", kept: true },
      { ply: 3, grade: "inaccuracy", kept: true },
      { ply: 5, grade: "blunder", kept: true },
    ];
    expect(tallyOf(marks)).toEqual({ best: 0, good: 1, inaccuracy: 1, blunder: 1, fixed: 1 });
  });

  it("아무 수도 없으면 모두 0 이다", () => {
    expect(tallyOf([])).toEqual({ best: 0, good: 0, inaccuracy: 0, blunder: 0, fixed: 0 });
  });
});
