// 같은 수 되풀이(현대 규칙) - 세 번째로 같은 수를 두려는지
//
// 여기 수순이 엔진 탐색의 판정과 맞는지는 scripts/verify-engine.mjs 가 진짜 엔진으로 견준다.

import { describe, expect, it } from "vitest";
import { START_FEN } from "./board";
import { repeatCandidate, withoutRepeat } from "./repetition";

/** 초의 차(a1-a2)와 한의 차(a10-a9)가 제자리를 오간다. 네 수가 한 번 왕복이다. */
const 왕복 = ["a1a2", "a10a9", "a2a1", "a9a10"];
const 두번왕복 = [...왕복, ...왕복];

const of = (moves: string[], fen = START_FEN) => repeatCandidate(fen, moves);

describe("되풀이 수 찾기", () => {
  it("같은 기물이 두 번 왕복했으면 세 번째로 나가는 수를 찾는다", () => {
    expect(of(두번왕복)?.move).toBe("a1a2");
    // 한 수 뒤 한의 차례에서는 한의 수가 걸린다.
    expect(of([...두번왕복, "i1i2"])?.move).toBe("a10a9");
  });

  it("두 번째까지는 걸리지 않는다", () => {
    for (let n = 0; n < 두번왕복.length; n++) expect(of(두번왕복.slice(0, n))).toBeNull();
  });

  it("앞에 다른 수가 있어도 마지막 두 왕복만 본다", () => {
    expect(of(["i1i2", "i10i9", ...두번왕복])?.move).toBe("a1a2");
  });

  it("중간에 다른 수를 두었으면 걸리지 않는다", () => {
    expect(of([...왕복, "i1i2", "a10a9", "a1a2", "a9a10", "a2a1", "a10a9"])).toBeNull();
  });

  it("기물 둘을 번갈아 움직이거나 세 자리를 도는 것은 걸리지 않는다", () => {
    const 둘 = ["a1a2", "a10a9", "i1i2", "a9a10", "a2a1", "a10a9", "i2i1", "a9a10"];
    expect(of([...둘, ...둘])).toBeNull();
    const 세자리 = ["a1a2", "a10a9", "a2a3", "a9a10", "a3a1", "a10a9", "a1a2", "a9a10", "a2a3", "a10a9", "a3a1", "a9a10"];
    expect(of(세자리)).toBeNull();
  });

  it("졸·마도 걸리고, 궁·사는 걸리지 않는다", () => {
    expect(of([...Array(2)].flatMap(() => ["a4b4", "a7b7", "b4a4", "b7a7"]))?.move).toBe("a4b4");
    expect(of([...Array(2)].flatMap(() => ["b1c3", "b10c8", "c3b1", "c8b10"]))?.move).toBe("b1c3");
    expect(of([...Array(2)].flatMap(() => ["e2e1", "e9e10", "e1e2", "e10e9"]))).toBeNull();
    expect(of([...Array(2)].flatMap(() => ["d1d2", "d10d9", "d2d1", "d9d10"]))).toBeNull();
  });

  it("한수쉼을 되풀이하는 것은 걸리지 않고, 상대의 한수쉼은 상관없다", () => {
    expect(of([...Array(4)].flatMap(() => ["e2e2", "a10a9"]))).toBeNull();
    expect(of([...Array(2)].flatMap(() => ["a1a2", "e9e9", "a2a1", "e9e9"]))?.move).toBe("a1a2");
  });

  it("그 사이에 잡은 수가 있으면 걸리지 않는다", () => {
    // 초의 차가 a7 의 병을 잡으며 나가 왕복한다(a6 → a7). 첫 수가 잡은 수다.
    const fen = "4k4/9/9/p8/R8/9/9/9/4K4/8r w - - 0 1";
    const 잡으며 = ["a6a7", "i1i2", "a7a6", "i2i1", "a6a7", "i1i2", "a7a6", "i2i1"];
    expect(of(잡으며, fen)).toBeNull();
    // 잡은 것이 여덟 수보다 앞이면 걸린다.
    expect(of([...잡으며, "a6a5", "i1i2", "a5a6", "i2i1", "a6a5", "i1i2", "a5a6", "i2i1"], fen)?.move).toBe("a6a5");
    // 상대가 잡은 것도 같다.
    const 상대 = "4k4/9/9/8p/R8/9/P8/9/4K4/r8 w - - 0 1";
    expect(of(["a6b6", "a1a4", "b6a6", "i7i6", "a6b6", "i6i5", "b6a6", "i5i4"], 상대)).toBeNull();
  });

  it("갈 자리에 기물이 있으면(잡는 수가 되면) 걸리지 않는다", () => {
    // 초의 차가 a5-a6 을 오가는데 마지막에 한의 차가 a6 에 섰다.
    const fen = "4k4/9/9/8r/9/R8/9/9/4K4/9 w - - 0 1";
    const moves = ["a5a6", "i7i8", "a6a5", "i8i7", "a5a6", "i7i6", "a6a5"];
    expect(of([...moves, "i6a6"], fen)).toBeNull();
    expect(of([...moves, "i6b6"], fen)?.move).toBe("a5a6");
  });

  it("장군인지 볼 국면은 되풀이한 다섯 수의 앞이다", () => {
    expect(of(두번왕복)?.checkPlies).toEqual([8, 6, 4, 2, 0]);
    expect(of(["i1i2", "i10i9", ...두번왕복])?.checkPlies).toEqual([10, 8, 6, 4, 2]);
  });
});

describe("막힌 수를 뺀 목록", () => {
  it("막힌 수만 빠지고, 없으면 받은 목록 그대로다", () => {
    const legal = new Set(["a1a2", "a1a3", "e2e2"]);
    expect([...withoutRepeat(legal, "a1a2")]).toEqual(["a1a3", "e2e2"]);
    expect(withoutRepeat(legal, null)).toBe(legal);
  });
});
