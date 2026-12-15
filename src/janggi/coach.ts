// 코치 대국 - 내 수의 등급을 보고 멈출지 정하고, 판이 끝나면 등급별로 센다
//
// 등급은 여기서 매기지 않는다. 복기와 같은 기준(review.ts 의 reviewMove)이 매긴 것을 받기만 한다.
// 코치용 문턱을 따로 두면 같은 수가 복기와 코치에서 다른 등급이 된다.

import type { MoveGrade } from "./review";

/** 내 수 뒤에 AI 가 바로 두는지(go), 멈추고 다시 둘 기회를 주는지(pause). */
export type CoachStop = "go" | "pause";

/**
 * 큰 실수만 멈춘다(사용자가 정함, 2026-12-15). 아쉬운 수까지 멈추면 거의 매 수 흐름이 끊긴다 -
 * 복기의 "그 수 전부터 다시 두기" 를 큰 실수에서만 여는 것(canPracticeFrom)과 같은 까닭이다.
 */
export const stopOf = (grade: MoveGrade): CoachStop => (grade === "blunder" ? "pause" : "go");

/**
 * 아쉬운 수 뒤 AI 가 두기까지 기다리는 시간(ms). 둔 직후 판에 AI의 수 화살표가 서는데, AI 가 바로 두면 화살표가
 * 사라져 볼 틈이 없었다(사용자 결정, 2026-12-15). 멈추지는 않는다 - 멈추는 것은 큰 실수뿐이다(stopOf).
 */
export const INACCURACY_SHOW_MS = 2_000;

/** 코치가 매긴 내 수 하나. */
export interface CoachMark {
  /** 이 수를 둔 뒤의 수 번호(history 의 자리) */
  ply: number;
  grade: MoveGrade;
  /** false 면 [다시 두기]로 물린 수다. */
  kept: boolean;
}

export interface CoachTally {
  best: number;
  good: number;
  inaccuracy: number;
  blunder: number;
  /** 다시 둬서 고친 큰 실수 */
  fixed: number;
}

/**
 * 판 요약. 남은 수(kept)는 등급별로 세고, 물린 큰 실수는 fixed 로 따로 센다.
 * 물린 수는 큰 실수뿐이다(멈추는 것이 큰 실수뿐이라). 다른 등급이 물린 채로 오면 세지 않는다.
 */
export function tallyOf(marks: readonly CoachMark[]): CoachTally {
  const t: CoachTally = { best: 0, good: 0, inaccuracy: 0, blunder: 0, fixed: 0 };
  for (const m of marks) {
    if (m.kept) t[m.grade] += 1;
    else if (m.grade === "blunder") t.fixed += 1;
  }
  return t;
}
