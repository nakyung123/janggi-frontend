// 같은 수 되풀이 - 현대(카카오) 규칙에서 세 번째부터 막는 수
//
// 엔진(Fairy-Stockfish)의 합법수 목록(go perft 1)은 되풀이를 거르지 않는다. 탐색은 되풀이해
// 둔 쪽의 패로 본다. 그래서 이 앱은 그 수를 아예 두지 못하게 한다(패로 끝내지 않는다).
//
// 막는 것: 둘 차례인 쪽의 최근 네 수가 A→B, B→A, A→B, B→A 일 때의 A→B.
// 막지 않는 것(엔진 position.cpp 의 moveRepetition 조건과 같다):
//   · 궁·사의 수, 한수쉼
//   · 그 여덟 수(양쪽) 안에 잡은 수가 있을 때, 이번 수가 잡는 수일 때
//   · 이번 수나 그 네 수를 둘 때 장군을 받고 있었을 때. 장군인지는 엔진만 안다. 물어볼 국면을
//     checkPlies 로 돌려준다(engine/useEngine.ts 가 묻는다).
// 엔진은 이보다 넓게 본다(첫 A→B 가 다른 자리에서 왔을 때, 사이에 한수쉼을 했을 때). 그것까지
// 막지는 않는다. 앱이 막는 수는 늘 엔진도 지는 것으로 보는 수다(scripts/verify-engine.mjs).

import { applyMove, parseFen } from "./board";
import { splitMove } from "./notation";

export interface RepeatCandidate {
  /** 세 번째로 같은 수. 장군이 아니었으면 막는다. */
  move: string;
  /** 둘 차례인 쪽이 장군을 받고 있었는지 볼 국면들. 시작 국면에서 둔 수의 개수다. */
  checkPlies: number[];
}

/** 되풀이를 이루는 수(양쪽). A→B, B→A, A→B, B→A 와 그 사이 상대의 수. */
const SPAN = 8;

export function repeatCandidate(startFen: string, moves: string[]): RepeatCandidate | null {
  const n = moves.length;
  if (n < SPAN) return null;
  const move = moves[n - SPAN];
  const { from, to } = splitMove(move);
  if (!from) return null;
  const back = to + from;
  if (moves[n - 6] !== back || moves[n - 4] !== move || moves[n - 2] !== back) return null;

  let pos = parseFen(startFen);
  for (let i = 0; i < n; i++) {
    const m = splitMove(moves[i]);
    if (i >= n - SPAN && m.from !== m.to && pos.board[m.to]) return null;
    pos = applyMove(pos, m.from, m.to);
  }
  // 한수쉼은 궁의 수로 적힌다(e2e2). 궁을 빼면 같이 빠진다.
  const piece = pos.board[from]?.toLowerCase();
  if (!piece || piece === "k" || piece === "a" || pos.board[to]) return null;

  return { move, checkPlies: [n, n - 2, n - 4, n - 6, n - 8] };
}

/** 합법수에서 막힌 수를 뺀 것. 막힌 수가 없으면 받은 목록 그대로다(참조도 같다). */
export function withoutRepeat(legal: Set<string>, banned: string | null): Set<string> {
  if (banned === null) return legal;
  return new Set([...legal].filter((m) => m !== banned));
}
