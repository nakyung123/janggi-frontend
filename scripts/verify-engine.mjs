// 엔진 부팅 검증 스크립트 (①단계 확인용)
//
// 브라우저 UI를 만들기 전에, Fairy-Stockfish WASM 이 Node 에서
//   - 장기(janggi) 변형을 인식하는지
//   - 장기 NNUE 신경망을 물고 평가하는지
//   - 임의 FEN 국면(판 커스텀)을 받아 수를 찾는지
//   - 앱이 되풀이로 막는 수(src/janggi/repetition.ts)를 엔진 탐색도 지는 것으로 보는지(현대 규칙)
// 를 먼저 확인한다. 여기서 실패하면 UI 작업은 전부 헛수고다.

import { createRequire, registerHooks } from "node:module";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE_DIR = join(ROOT, "public", "engine");
const NNUE_NAME = "janggi-9991472750de.nnue";
// 신경망은 압축해서 둔다(scripts/fetch-engine.mjs). 브라우저가 풀듯 여기서도 푼다.
const NNUE_GZ = NNUE_NAME + ".gz.bin";

const require = createRequire(import.meta.url);

// 장기 초기 국면. wasm 바이너리에 내장된 값과 동일하다.
// r=차 n=마 b=상 a=사 k=궁 c=포 p=졸/병, 대문자=한(漢), 소문자=초(楚)
const START_FEN =
  "rnba1abnr/4k4/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/4K4/RNBA1ABNR w - - 0 1";

// 판 커스텀 검증용 국면: 한(漢)이 차 둘과 포 하나만 남고 초(楚)는 궁과 사 둘뿐인 종반.
// 사람이 직접 편집해서 만들 법한, 초기 배치와 무관한 국면이다.
const CUSTOM_FEN = "4k4/4a4/3a5/9/9/9/9/2C6/9/R3K3R w - - 0 1";

async function createEngine() {
  const Stockfish = require(join(ENGINE_DIR, "stockfish.js"));
  // Node 24 에는 전역 fetch 가 있어서, 엠스크립튼이 .wasm 을 브라우저처럼 fetch 로
  // 받으려다 파일 경로에서 "unknown scheme" 으로 실패한다.
  // 바이너리를 직접 넘겨 그 경로를 건너뛴다. 브라우저에서도 같은 방식을 쓴다.
  const wasmBinary = new Uint8Array(
    await readFile(join(ENGINE_DIR, "stockfish.wasm"))
  );
  return Stockfish({ wasmBinary });
}

// UCI 는 줄 단위 비동기 프로토콜이라, 원하는 줄이 나올 때까지 모으는 헬퍼가 필요하다.
class Uci {
  constructor(engine) {
    this.engine = engine;
    this.lines = [];
    this.waiters = [];
    engine.addMessageListener((line) => {
      this.lines.push(line);
      for (const w of this.waiters.slice()) {
        w.buffer.push(line);
        if (w.done(line)) {
          this.waiters.splice(this.waiters.indexOf(w), 1);
          w.resolve(w.buffer);
        }
      }
    });
  }
  send(cmd) {
    this.engine.postMessage(cmd);
  }
  until(done, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
      const w = { buffer: [], done, resolve };
      this.waiters.push(w);
      setTimeout(() => {
        if (this.waiters.includes(w)) {
          this.waiters.splice(this.waiters.indexOf(w), 1);
          reject(new Error(`시간 초과: 기다리던 응답이 오지 않았습니다.`));
        }
      }, timeoutMs).unref?.();
    });
  }
  async cmd(command, done) {
    const p = this.until(done);
    this.send(command);
    return p;
  }
  async ready() {
    return this.cmd("isready", (l) => l === "readyok");
  }
}

const check = (label, ok, detail = "") => {
  console.log(`  ${ok ? "✅" : "❌"} ${label}${detail ? " — " + detail : ""}`);
  if (!ok) process.exitCode = 1;
  return ok;
};

// 앱의 TypeScript 파일을 그대로 부른다(Node 가 타입을 지우고 읽는다). 앱 코드는 확장자 없이
// 서로를 가져오므로 .ts 를 붙여 찾게 한다.
async function loadRepetition() {
  registerHooks({
    resolve: (specifier, context, next) =>
      specifier.startsWith("./") && context.parentURL?.endsWith(".ts")
        ? next(specifier + ".ts", context)
        : next(specifier, context),
  });
  return import("../src/janggi/repetition.ts");
}

/** 네 수(양쪽)를 n 번 되풀이한 수순 */
const repeated = (moves, n) => Array.from({ length: n }, () => moves).flat();
const ROOKS = ["a1a2", "a10a9", "a2a1", "a9a10"];
// 장군을 받으며 되풀이한다: 한의 차가 e10→a10 으로 비켰다가 다시 e 줄에서 장군을 부르고, 초는 차로 막는다.
const CHECK_FEN = "3k5/9/9/9/4r4/9/9/R8/4K4/9 w - - 0 1";
const CHECKED = ["a3e3", "e6f6", "e3a3", "f6e6", "a3e3", "e6f6", "e3a3", "f6e6"];
// 같은 장군인데 돌아오는 수로 막는다. 마지막에는 장군이 아니다.
const CHECK_BACK_FEN = "3k5/9/9/9/5r3/9/9/4R4/4K4/9 w - - 0 1";
const CHECKED_BACK = ["e3a3", "f6e6", "a3e3", "e6f6", "e3a3", "f6e6", "a3e3", "e6f6"];
// 초의 차가 a7 의 병을 잡으며 왕복을 시작한다.
const CAPTURE_FEN = "3k5/9/9/p8/R8/9/9/8r/4K4/9 w - - 0 1";

/**
 * [이름, 시작 국면, 수순, 볼 수, 앱이 막나, 엔진이 되풀이로 지는 것으로 보나]
 * 앱이 막는 수는 엔진도 지는 것으로 봐야 한다. 거꾸로는 아니다 - 엔진이 더 넓게 본다.
 */
const REPEATS = [
  ["차 왕복 세 번째", START_FEN, repeated(ROOKS, 2), "a1a2", true, true],
  ["차 왕복 세 번째(한)", START_FEN, [...repeated(ROOKS, 2), "i1i2"], "a10a9", true, true],
  ["차 왕복 두 번째", START_FEN, ROOKS, "a1a2", false, false],
  ["졸 왕복 세 번째", START_FEN, repeated(["a4b4", "a7b7", "b4a4", "b7a7"], 2), "a4b4", true, true],
  ["마 왕복 세 번째", START_FEN, repeated(["b1c3", "b10c8", "c3b1", "c8b10"], 2), "b1c3", true, true],
  ["포 왕복 세 번째", "3k5/9/9/9/9/8r/9/1C2P4/4K4/9 w - - 0 1", repeated(["b3f3", "i5i4", "f3b3", "i4i5"], 2), "b3f3", true, true],
  ["상 왕복 세 번째", "3k5/9/9/9/9/8r/9/9/4K4/2B6 w - - 0 1", repeated(["c1e4", "i5i6", "e4c1", "i6i5"], 2), "c1e4", true, true],
  ["궁 왕복 세 번째", START_FEN, repeated(["e2e1", "e9e10", "e1e2", "e10e9"], 2), "e2e1", false, false],
  ["사 왕복 세 번째", START_FEN, repeated(["d1d2", "d10d9", "d2d1", "d9d10"], 2), "d1d2", false, false],
  ["상대는 한수쉼만", START_FEN, repeated(["a1a2", "e9e9", "a2a1", "e9e9"], 2), "a1a2", true, true],
  ["중간에 다른 수", START_FEN, [...ROOKS, "i1i2", "a10a9", "a1a2", "a9a10", "a2a1", "a10a9"], "a1a2", false, false],
  ["기물 둘을 번갈아", START_FEN, repeated(["a1a2", "a10a9", "i1i2", "a9a10", "a2a1", "a10a9", "i2i1", "a9a10"], 2), "a1a2", false, false],
  ["잡으며 시작", CAPTURE_FEN, repeated(["a6a7", "i3i4", "a7a6", "i4i3"], 2), "a6a7", false, false],
  ["장군을 막으며 나가는 수", CHECK_FEN, CHECKED, "a3e3", false, false],
  ["장군을 막으며 돌아온 수", CHECK_BACK_FEN, CHECKED_BACK, "e3a3", false, false],
  ["중간에 한수쉼", START_FEN, [...repeated(ROOKS, 2), "e2e2", "a10a9"], "a1a2", false, true],
  ["첫 수가 다른 자리에서", START_FEN, ["a1a3", "a10a9", "a3a2", "a9a10", "a2a3", "a10a9", "a3a2", "a9a10"], "a2a3", false, true],
];

async function verifyModern(uci) {
  const { repeatCandidate, withoutRepeat } = await loadRepetition();
  const positionLine = (fen, moves) =>
    `position fen ${fen}` + (moves.length ? ` moves ${moves.join(" ")}` : "");
  const probe = async (fen, moves) => {
    uci.send(positionLine(fen, moves));
    const dump = await uci.cmd("d", (l) => l.startsWith("Checkers:"));
    const listed = await uci.cmd("go perft 1", (l) => l.startsWith("Nodes searched"));
    // position 명령은 둘 수 없는 수를 만나면 말없이 거기서 멈춘다. 다 두었는지 수 번호로 본다.
    const [, turn, , , , full] = dump.find((l) => l.startsWith("Fen:")).slice(4).trim().split(/\s+/);
    const plies = (Number(full) - 1) * 2 + (turn === "b" ? 1 : 0);
    if (plies !== moves.length) throw new Error(`둘 수 없는 수가 있다(${plies}/${moves.length}): ${moves.join(" ")}`);
    return {
      check: dump.find((l) => l.startsWith("Checkers:")).slice("Checkers:".length).trim() !== "",
      legal: listed.map((l) => l.match(/^(\S+): \d+$/)?.[1]).filter(Boolean),
    };
  };

  uci.send("setoption name UCI_Variant value janggimodern");
  uci.send("setoption name MultiPV value 1");
  await uci.ready(); // 앞에서 물은 d 의 남은 줄을 흘려보낸다
  console.log("\n  [현대 규칙의 되풀이: 앱이 막나 / 엔진이 지는 것으로 보나]");
  for (const [name, fen, moves, move, appExpected, engineExpected] of REPEATS) {
    const now = await probe(fen, moves);
    const candidate = repeatCandidate(fen, moves);
    let app = candidate?.move === move;
    for (const ply of candidate?.checkPlies ?? []) {
      if ((await probe(fen, moves.slice(0, ply))).check) app = false;
    }
    // 앞 국면의 해시가 남으면 점수가 달라질 수 있다.
    uci.send("ucinewgame");
    uci.send(positionLine(fen, moves));
    const out = await uci.cmd(`go depth 4 searchmoves ${move}`, (l) => l.startsWith("bestmove"));
    const score = out.filter((l) => l.includes(" score ")).at(-1)?.match(/score (\w+ -?\d+)/)?.[1];
    const lost = score === "mate 0";
    check(
      name,
      now.legal.includes(move) && app === appExpected && lost === engineExpected,
      `앱 ${app ? "막음" : "둠"} / 엔진 ${lost ? "짐" : "괜찮음"}(${score})`
    );
  }

  // 가장 낮은 급수는 최선수를 거의 고르지 않는다. searchmoves 를 걸면 막힌 수를 내놓지 않는지 본다.
  const moves = repeated(ROOKS, 2);
  const banned = repeatCandidate(START_FEN, moves).move;
  const allowed = [...withoutRepeat(new Set((await probe(START_FEN, moves)).legal), banned)];
  uci.send("setoption name Skill Level value -20");
  let played = 0;
  for (let i = 0; i < 30; i++) {
    uci.send("ucinewgame");
    uci.send(positionLine(START_FEN, moves));
    const out = await uci.cmd(`go nodes 1500 searchmoves ${allowed.join(" ")}`, (l) => l.startsWith("bestmove"));
    if (out.at(-1).split(" ")[1] === banned) played++;
  }
  uci.send("setoption name Skill Level value 20");
  check("가장 낮은 급수도 막힌 수를 내놓지 않는다", played === 0, `30번 가운데 ${played}번`);

  // 빅장: 두 궁이 마주 본 채 받은 쪽이 한수쉼을 둔 국면. 표준은 판이 끝나(합법수 0) 현대는 이어진다.
  const facing = ["4k4/9/9/9/9/9/9/9/R8/3K5 w - - 0 1", ["d1e1", "e10e10"]];
  const modern = (await probe(...facing)).legal.length;
  uci.send("setoption name UCI_Variant value janggi");
  const standard = (await probe(...facing)).legal.length;
  check("현대 규칙에는 빅장이 없다", modern > 0 && standard === 0, `합법수 현대 ${modern}, 표준 ${standard}`);
}

async function main() {
  console.log("장기 엔진 검증 시작\n");

  const engine = await createEngine();
  const uci = new Uci(engine);

  // --- 1. UCI 핸드셰이크 + 변형 목록 확인 -------------------------------
  const handshake = await uci.cmd("uci", (l) => l === "uciok");
  const variantLine = handshake.find((l) =>
    l.startsWith("option name UCI_Variant")
  );
  const variants = variantLine
    ? variantLine.split(" var ").slice(1).map((s) => s.trim())
    : [];
  check("UCI 핸드셰이크", handshake.includes("uciok"));
  check(
    "장기 변형 지원",
    variants.includes("janggi"),
    `총 ${variants.length}종 중 janggi 계열: ${variants
      .filter((v) => v.startsWith("janggi"))
      .join(", ")}`
  );

  // --- 2. 장기 NNUE 신경망 주입 -----------------------------------------
  // 엠스크립튼 가상 파일시스템에 신경망을 써넣고 EvalFile 로 가리킨다.
  // 브라우저에서도 완전히 동일한 방식이다.
  // 순서가 중요하다. UCI_Variant 는 다음 `position` 명령을 받아야 실제로 적용되고,
  // EvalFile 은 그 뒤에 걸어야 장기용 신경망으로 인식된다.
  const nnue = new Uint8Array(gunzipSync(await readFile(join(ENGINE_DIR, NNUE_GZ))));
  engine.FS.writeFile("/" + NNUE_NAME, nnue);
  uci.send("setoption name UCI_Variant value janggi");
  uci.send(`position fen ${START_FEN}`);
  uci.send(`setoption name EvalFile value /${NNUE_NAME}`);
  uci.send("setoption name Threads value 1");
  uci.send("setoption name Hash value 64");
  await uci.ready();

  // `eval` 은 첫 줄에 어떤 평가 방식이 쓰이는지 알려준다.
  // 신경망이 안 붙으면 "classical evaluation enabled" 가 나온다.
  uci.send(`position fen ${START_FEN}`);
  const evalOut = await uci.cmd("eval", (l) => l.includes("evaluation"));
  const evalLine = evalOut.find((l) => l.includes("evaluation"))?.trim() ?? "";
  check(
    "NNUE 신경망 적용",
    evalLine.includes("NNUE evaluation using"),
    evalLine.replace("info string ", "")
  );

  // --- 3. 초기 국면 탐색 -------------------------------------------------
  uci.send(`position fen ${START_FEN}`);
  await uci.ready();
  const startDump = await uci.cmd("d", (l) => l.startsWith("Fen:"));
  console.log("\n" + startDump.filter((l) => l.trim() !== "").join("\n") + "\n");
  check(
    "초기 국면 로드",
    startDump.some((l) => l.startsWith("Fen:") && l.includes("rnba1abnr")),
    startDump.find((l) => l.startsWith("Fen:"))?.trim()
  );

  uci.send("setoption name MultiPV value 3");
  await uci.ready();
  const search1 = await uci.cmd("go depth 16", (l) =>
    l.startsWith("bestmove")
  );
  const best1 = search1.find((l) => l.startsWith("bestmove"))?.split(" ")[1];
  const pvs1 = search1.filter((l) => l.includes(" multipv ") && l.includes(" pv "));
  console.log("\n  [초기 국면 후보수 3개]");
  for (const pv of pvs1.slice(-3)) {
    const m = pv.match(/depth (\d+).* multipv (\d+) score (cp|mate) (-?\d+).* pv (.+)$/);
    if (m) {
      console.log(
        `    ${m[2]}위  깊이 ${m[1]}  평가 ${m[3] === "cp" ? (m[4] / 100).toFixed(2) : "#" + m[4]}  수순 ${m[5].split(" ").slice(0, 6).join(" ")}`
      );
    }
  }
  console.log("");
  check("초기 국면 최선수 산출", Boolean(best1) && best1 !== "(none)", best1);

  // --- 4. 임의 편집 국면 탐색 (판 커스텀 핵심 검증) ----------------------
  uci.send(`position fen ${CUSTOM_FEN}`);
  await uci.ready();
  const customDump = await uci.cmd("d", (l) => l.startsWith("Fen:"));
  const customFen = customDump.find((l) => l.startsWith("Fen:"))?.replace("Fen: ", "").trim();
  check(
    "임의 편집 국면 수용",
    customFen?.startsWith("4k4/4a4/3a5"),
    customFen
  );

  const search2 = await uci.cmd("go depth 18", (l) => l.startsWith("bestmove"));
  const best2 = search2.find((l) => l.startsWith("bestmove"))?.split(" ")[1];
  const lastInfo = search2.filter((l) => l.includes(" score ")).at(-1) ?? "";
  const scoreMatch = lastInfo.match(/score (cp|mate) (-?\d+)/);
  check(
    "임의 편집 국면 최선수 산출",
    Boolean(best2) && best2 !== "(none)",
    `${best2}, 평가 ${
      scoreMatch
        ? scoreMatch[1] === "cp"
          ? (scoreMatch[2] / 100).toFixed(2)
          : "#" + scoreMatch[2]
        : "?"
    }`
  );

  // --- 5. 잘못된 국면 거부 확인 -----------------------------------------
  // 편집 모드에서 사용자가 이상한 판을 만들었을 때 엔진이 어떻게 반응하는지 본다.
  uci.send("position fen 9/9/9/9/9/9/9/9/9/9 w - - 0 1");
  await uci.ready();
  const emptyDump = await uci.cmd("d", (l) => l.startsWith("Fen:"));
  console.log(
    `\n  [참고] 빈 판 입력 시 엔진 응답: ${emptyDump
      .find((l) => l.startsWith("Fen:"))
      ?.trim()}`
  );

  // --- 6. 현대 규칙: 되풀이로 막는 수와 빅장 -------------------------------
  await verifyModern(uci);

  console.log(
    `\n${process.exitCode ? "일부 검증 실패" : "모든 검증 통과"}\n`
  );
  process.exit(process.exitCode ?? 0);
}

main().catch((err) => {
  console.error("\n[verify-engine] 실패:", err);
  process.exit(1);
});
