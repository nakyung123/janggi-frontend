// 행마 계산(moves.ts)이 엔진과 같은지 - 무작위 국면에서 견준다
//
// moves.ts 는 장군을 보지 않는 행마 계산이다. 배우기 화면은 기물 하나의 움직임을 보이는 데 쓰고, 혼자
// 장기(solo.ts)는 그 결과를 그대로 "둘 수 있는 수" 로 쓴다 - 혼자 장기의 판에는 궁이 없어서 장군을
// 따질 일이 없기 때문이다. 그래서 moves.ts 의 행마가 대국(엔진)과 같아야 한다. 다르면 대국에서
// 안 되는 움직임이 혼자 장기에서 되거나, 그 반대가 된다.
//
// 엔진은 궁이 있어야 판을 받는다. 그래서 두 궁을 궁성에 놓은 무작위 국면에서 둘 차례 쪽의
// pieceMoves 와 엔진 합법수(한수쉼 뺌)를 견주고, 차이는 궁 때문인 것만 있어야 한다:
//   - 엔진에만 있는 수: 없어야 한다. 모든 국면에서 본다.
//   - moves.ts 에만 있는 수: 두고 나면 내 궁이 장군인 수여야 한다(그 국면에 내 차례를 다시 주고 엔진에
//     묻는다).
//
// 처음부터 궁에 묶인 국면에서는 moves.ts 에만 있는 수를 가리지 않고 따로 센다. 그런 국면에서는 엔진이
// 대부분의 수를 막아서, moves.ts 의 틀린 수도 "궁 때문" 으로 분류된다:
//   - 둘 차례 쪽이 이미 장군을 받고 있다. 장군을 풀지 않는 틀린 수도 두고 나면 장군이다.
//   - 빅장이 있는 규칙(표준·전통)에서 두 궁이 이미 마주 본다(빅장). 엔진은 빅장을 받은 쪽이 풀지 않는
//     수를 막아서, 빅장을 풀지 않는 틀린 수가 가려진다. 현대 규칙에는 빅장이 없어 이 차이가 없다
//     (status.ts 의 variantRules).
// 규칙마다 PER_VARIANT 국면은 이 둘이 아닌 국면, 곧 양쪽을 다 견준 국면으로 채운다.
//
// 남는 빈틈: 옮기면 내 궁이 드러나는 기물의 틀린 수는 여전히 장군으로 분류될 수 있다. 행마
// 계산은 국면마다 따로 짜지 않아서, 같은 틀린 행마는 그 기물이 묶이지 않은 다른 국면에서 잡힌다.
//
// 씨앗을 정해 두어 늘 같은 국면을 본다. 엔진 패키지 판이 오르거나 moves.ts 를 고치면 다시 돌아
// 어긋남을 잡는다. 엔진은 앱이 싣는 것과 같은 패키지다(test/nodeEngine.ts).

import { beforeAll, describe, expect, it } from "vitest";
import { openNodeEngine } from "../test/nodeEngine";
import type { NodeEngine } from "../test/nodeEngine";
import type { Board, Position, Square } from "./board";
import { FILES, RANKS, applyMove, palaceOf, rankOf, sq, toFen } from "./board";
import { pieceMoves } from "./moves";
import { splitMove } from "./notation";
import type { PieceChar, Side } from "./pieces";
import { sideOf } from "./pieces";
import { variantRules } from "./status";

const VARIANTS = ["janggi", "janggimodern", "janggitraditional"] as const;
type VariantName = (typeof VARIANTS)[number];
/** 규칙마다 볼 국면 수. 2026-11-09 에 1,500 국면 × 씨앗 둘로 잰 것을 작게 줄였다(어긋남 0). */
const PER_VARIANT = 300;

const SQUARES: Square[] = [];
for (let f = 0; f < FILES; f++) for (let r = 1; r <= RANKS; r++) SQUARES.push(sq(f, r));
const PALACE: Record<Side, Square[]> = {
  cho: SQUARES.filter((s) => palaceOf(s) === "cho"),
  han: SQUARES.filter((s) => palaceOf(s) === "han"),
};
const TYPES = ["r", "c", "n", "b", "a", "p"];

/**
 * 정해진 씨앗의 난수(mulberry32, 주기 2^32).
 *
 * 곱셈은 Math.imul 로 32비트 정수 안에서만 한다. 예전의 `s * 1103515245` 는 2^53 을 넘어 아랫자리가
 * 버려졌고, 그래서 수열이 짧게 되풀이되어 씨앗 7 에서 국면 600개 가운데 517개만 서로 달랐다.
 */
function randomOf(seed: number) {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { rand, pick: <T,>(list: T[]): T => list[Math.floor(rand() * list.length)] };
}

/** 두 궁 + 기물 4~13개. 사는 제 궁성에 놓는다(대국과 같다). */
function randomPosition(r: ReturnType<typeof randomOf>): Position {
  const board: Board = { [r.pick(PALACE.cho)]: "K" };
  const hanKing = r.pick(PALACE.han.filter((s) => !board[s]));
  board[hanKing] = "k";
  const n = 4 + Math.floor(r.rand() * 10);
  for (let k = 0; k < n; k++) {
    const side: Side = r.rand() < 0.5 ? "cho" : "han";
    const type = r.pick(TYPES);
    const at = type === "a" ? r.pick(PALACE[side]) : r.pick(SQUARES);
    if (!board[at]) board[at] = (side === "cho" ? type.toUpperCase() : type) as PieceChar;
  }
  return { board, turn: r.rand() < 0.5 ? "cho" : "han", halfmove: 0, fullmove: 1 };
}

const kingOf = (board: Board, side: Side) =>
  Object.keys(board).find((s) => board[s] === (side === "cho" ? "K" : "k"));

/** 두 궁이 같은 세로줄에서 사이에 아무것도 없이 마주 보는지(빅장). */
function facing(board: Board): boolean {
  const cho = kingOf(board, "cho");
  const han = kingOf(board, "han");
  if (!cho || !han || cho[0] !== han[0]) return false;
  for (let r = rankOf(cho) + 1; r < rankOf(han); r++) if (board[cho[0] + r]) return false;
  return true;
}

const bikjangOf = (variant: VariantName) => variantRules(variant).bikjangRule;

const isPass = (m: string) => m.slice(0, m.length / 2) === m.slice(m.length / 2);

interface Result {
  positions: number;
  captures: number;
  /** moves.ts 에만 있고 두면 내 궁이 장군인 수 */
  selfCheck: number;
  /** 둘 차례 쪽이 처음부터 장군을 받던 국면(엔진에만 있는 수만 견줬다) */
  inCheck: number;
  /** 빅장이 있는 규칙에서 두 궁이 처음부터 마주 본 국면(엔진에만 있는 수만 견줬다) */
  facing: number;
  problems: string[];
}

async function compare(engine: NodeEngine, variant: VariantName, seed: number): Promise<Result> {
  engine.variant(variant);
  const r = randomOf(seed);
  const result: Result = { positions: 0, captures: 0, selfCheck: 0, inCheck: 0, facing: 0, problems: [] };
  const bikjangRule = bikjangOf(variant);
  while (result.positions < PER_VARIANT) {
    const pos = randomPosition(r);
    const mine = (c: PieceChar) => sideOf(c) === pos.turn;
    const pseudo: string[] = [];
    for (const [from, piece] of Object.entries(pos.board)) {
      if (mine(piece)) for (const to of pieceMoves(pos.board, from)) pseudo.push(from + to);
    }
    // 상대 궁을 바로 잡을 수 있는 국면은 대국에서 나오지 않는다(앞 수가 장군을 두고 둔 것). 뺀다.
    const enemyKing = kingOf(pos.board, pos.turn === "cho" ? "han" : "cho");
    if (pseudo.some((m) => splitMove(m).to === enemyKing)) continue;

    const fen = toFen(pos);
    const start = await engine.probe(fen);
    const engineMoves = new Set(start.legal.filter((m) => !isPass(m)));
    for (const m of engineMoves) if (!pseudo.includes(m)) result.problems.push(`${variant} ${fen}: ${m} 은 엔진에만 있음`);
    // 처음부터 궁에 묶인 국면은 moves.ts 에만 있는 수를 가리지 않는다(머리 주석).
    if (start.checkers.length > 0) {
      result.inCheck += 1;
      continue;
    }
    if (bikjangRule && facing(pos.board)) {
      result.facing += 1;
      continue;
    }
    result.positions += 1;
    result.captures += pseudo.filter((m) => pos.board[splitMove(m).to]).length;
    for (const m of pseudo) {
      if (engineMoves.has(m)) continue;
      const { from, to } = splitMove(m);
      // 두고 나서 내 차례를 다시 주면, 엔진의 Checkers 가 내 궁에 장군을 거는 기물을 말한다.
      const after = { ...applyMove(pos, from, to), turn: pos.turn };
      if ((await engine.probe(toFen(after))).checkers.length > 0) result.selfCheck += 1;
      else result.problems.push(`${variant} ${fen}: ${m} 은 moves.ts 에만 있고 궁 때문도 아님`);
    }
  }
  return result;
}

describe("moves.ts 와 엔진의 행마", () => {
  let engine: NodeEngine;
  beforeAll(async () => {
    engine = await openNodeEngine();
  }, 30_000);

  it.each(VARIANTS)("%s - 무작위 국면에서 차이는 두면 내 궁이 장군인 수뿐이다", async (variant) => {
    const result = await compare(engine, variant, 7);
    expect(result.problems).toEqual([]);
    // 시험이 헛돌지 않는지: 양쪽을 다 견준 국면을 다 봤고, 잡는 수와 궁 때문에 갈린 수가 실제로 나왔다.
    expect(result.positions).toBe(PER_VARIANT);
    expect(result.captures).toBeGreaterThan(100);
    expect(result.selfCheck).toBeGreaterThan(0);
    // 따로 센 국면도 실제로 나왔다(엔진에만 있는 수는 거기서도 봤다). 마주 본 국면은 빅장이 있는 규칙에서만 뺀다.
    expect(result.inCheck).toBeGreaterThan(0);
    if (bikjangOf(variant)) expect(result.facing).toBeGreaterThan(0);
    else expect(result.facing).toBe(0);
  }, 60_000);
});
