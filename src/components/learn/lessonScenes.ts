// 규칙·용어 화면의 장면 - 판 하나와, 그 위에서 차례로 일어나는 일
//
// 장면은 처음 판(board)에서 시작해 단계(steps)를 하나씩 밟는다. 단계는 수 하나(move), 한수쉼(pass),
// 판 바꾸기(board, 상차림처럼 한 번에 여러 기물이 바뀔 때) 셋 중 하나다. 단계마다 판 아래 한 줄(note)이
// 바뀌고, 판 가운데에 "장군!" 같은 말(callout)이 뜰 수 있다.
//
// 장면이 하는 말이 판과 맞아야 한다. "장군" 이라고 적은 단계는 정말 궁을 잡을 수 있어야 하고, "외통" 은
// 정말 피할 길이 없어야 한다. 단계에 적은 checked · mate · facing 을 테스트(learn.test.tsx)가 행마 계산
// (janggi/moves.ts)으로 따진다. 장면을 더하거나 고치면 테스트를 돌린다.
//
// 글은 대한장기협회 누리집의 대국 규칙과 장기 용어를 우리 말로 다시 쓴 것이다. 이 앱이 정한 것(규칙마다
// 다른 빅장, 200수 뒤 점수)은 이 앱의 것이라고 적는다.

import type { Board, Square } from "../../janggi/board";
import { START_FEN, parseFen } from "../../janggi/board";
import { MATES } from "../../janggi/mate";
import type { PieceType, Side } from "../../janggi/pieces";
import { HAN_DEOM, charOf, pieceInfo } from "../../janggi/pieces";
import type { Setup } from "../../janggi/setups";
import { SETUPS, applySetup } from "../../janggi/setups";
import { MOVE_LIMIT, scoreBoard } from "../../janggi/status";

export type Step =
  | {
      move: [Square, Square];
      note: string;
      callout?: string;
      /** 이 수 뒤에 장군을 받고 있는 쪽. null 이면 양쪽 다 장군이 아니다(장군이 풀렸다). 적지 않으면 따지지 않는다. */
      checked?: Side | null;
      /** 이 수 뒤에 장군을 받은 쪽(checked)이 피할 길이 없다(외통) */
      mate?: boolean;
      /** 이 수 뒤에 두 궁이 마주 본다(빅장) */
      facing?: boolean;
    }
  | { pass: Side; note: string; callout?: string }
  | { board: Board; note: string };

export interface Lesson {
  id: string;
  title: string;
  /** 판 오른쪽(폰은 아래)에 서는 설명. 한두 줄로 둔다. 자세한 것은 판이 보여 준다. */
  lines: string[];
  board: Board;
  /**
   * 판에 점을 찍어 짚을 자리(궁성 9칸 같은 것). 기물이 선 칸은 찍지 않는다 - 판은 기물 칸의 점을
   * '잡을 수 있는 기물' 의 붉은 테로 그려서, 짚기만 하려던 기물이 잡힐 것처럼 보인다.
   */
  marks?: Square[];
  /** 처음 판 아래 한 줄 */
  note: string;
  steps: Step[];
  /** 설명 아래 덧붙일 것. 점수 장면은 양쪽 점수를 크게 보여 준다. */
  extra?: "score";
  /** 설명 아래 muted 줄들(규칙마다 다른 것처럼 판으로 못 보이는 것) */
  small?: string[];
}

const START = parseFen(START_FEN).board;

/** 초 쪽만 남긴 처음 차림. 상차림은 한쪽만 바꿔 보여도 된다. */
const CHO_START: Board = Object.fromEntries(
  Object.entries(START).filter(([, p]) => p === p.toUpperCase()),
);

/** 상을 어디에 두는 차림인지. 날개마다 안쪽(사 옆)이나 바깥쪽(차 옆)이다. */
export function wingsOf(s: Setup): string {
  if (s.left === s.right) return s.left === "in" ? "상 둘이 안쪽" : "상 둘이 바깥쪽";
  return s.left === "out" ? "왼쪽 상만 바깥쪽" : "오른쪽 상만 바깥쪽";
}

const PALACE_CHO: Square[] = ["d1", "e1", "f1", "d2", "e2", "f2", "d3", "e3", "f3"];

/** 점수가 높은 기물부터. 졸은 진영마다 이름이 달라 둘 다 적는다. */
const SCORED: PieceType[] = ["r", "c", "n", "b", "a", "p"];
export const SCORE_LINE = SCORED.map((t) => {
  const cho = pieceInfo(charOf(t, "cho"));
  const name = t === "p" ? `${cho.name}·${pieceInfo(charOf(t, "han")).name}` : cho.name;
  return `${name} ${cho.score}`;
}).join(" · ");

/** 처음 차림의 점수. 한은 덤이 들어 있다. */
export const START_SCORE = scoreBoard(parseFen(START_FEN));

// --- 규칙 --------------------------------------------------------------------

const 차림: Lesson = {
  id: "setup",
  title: "상차림",
  lines: [
    "마와 상은 자리를 바꿔 놓을 수 있습니다. 날개마다 상을 안쪽(사 옆)이나 바깥쪽(차 옆)에 두어 차림은 네 가지입니다.",
    "자기 왼쪽부터 읽은 순서로 부릅니다. 대국 화면의 '규칙 · 상차림' 에서 고릅니다.",
  ],
  board: applySetup(CHO_START, "cho", SETUPS[0]),
  note: `${SETUPS[0].name}: ${wingsOf(SETUPS[0])}`,
  steps: SETUPS.slice(1).map((s) => ({
    board: applySetup(CHO_START, "cho", s),
    note: `${s.name}: ${wingsOf(s)}`,
  })),
};

const 궁성: Lesson = {
  id: "palace",
  title: "궁성",
  lines: ["양쪽 진영 가운데의 3×3 자리입니다. X 자 대각선이 그어져 있습니다.", "궁과 사는 궁성 밖으로 나가지 못합니다."],
  board: { e2: "K", d1: "A", f1: "A" },
  marks: PALACE_CHO,
  note: "점을 찍은 아홉 칸이 초의 궁성입니다.",
  steps: [
    { move: ["e2", "f3"], note: "궁은 선을 따라 한 칸씩 갑니다. 가운데에서는 대각선으로도 갑니다." },
    { move: ["f3", "e3"], note: "궁성 맨 앞줄입니다. 더 앞으로는 나가지 못합니다." },
    { move: ["d1", "d2"], note: "사도 궁과 같이 궁성 안에서만 움직입니다." },
  ],
};

/** 장군·멍군이 같이 쓰는 판. 한 궁 e9, 초 차 a5. */
const 장군판: Board = { d2: "K", d1: "A", f1: "A", e9: "k", d10: "a", f10: "a", a5: "R" };

const 장군: Lesson = {
  id: "check",
  title: "장군",
  lines: [
    "다음 수에 상대 궁을 잡을 수 있게 두는 수입니다.",
    "장군을 받으면 반드시 풀어야 합니다. 궁을 피하거나, 막거나, 장군을 부른 기물을 잡습니다.",
  ],
  board: 장군판,
  note: "초 차가 왼쪽에 있습니다.",
  steps: [
    {
      move: ["a5", "e5"],
      callout: "장군!",
      checked: "han",
      note: "차가 한 궁과 같은 줄에 섰습니다. 사이에 아무것도 없어 다음 수에 궁을 잡을 수 있습니다.",
    },
  ],
};

const 멍군: Lesson = {
  id: "block",
  title: "멍군",
  lines: ["장군을 막는 수입니다. 궁과 장군을 부른 기물 사이에 내 기물을 세웁니다."],
  board: { ...장군판, d8: "a" },
  note: "초 차가 왼쪽에 있습니다.",
  steps: [
    { move: ["a5", "e5"], callout: "장군!", checked: "han", note: "초가 장군을 불렀습니다." },
    {
      move: ["d8", "e8"],
      callout: "멍군!",
      checked: null,
      note: "한 사가 차와 궁 사이에 섰습니다. 차는 사를 넘지 못해 장군이 풀렸습니다.",
    },
  ],
};

/** "g6f8" · "b7d10" 을 두 자리로. 10줄이 있어 글자 수로 자르면 안 된다. */
function squaresOf(uci: string): [Square, Square] {
  const m = /^([a-i]\d+)([a-i]\d+)$/.exec(uci);
  if (!m) throw new Error(`수 표기가 아닙니다: ${uci}`);
  return [m[1], m[2]];
}

/** 외통 문제 1수 1번. 문제 데이터가 이미 외통으로 검증한 국면이다. */
const MATE = MATES[0];

const 외통: Lesson = {
  id: "mate",
  title: "외통",
  lines: ["장군을 받았는데 피할 길이 없는 상태입니다. 외통을 당하면 집니다.", "외통 문제에서 직접 풀어 볼 수 있습니다."],
  board: parseFen(MATE.fen).board,
  note: "초 차례입니다. 한 궁은 맨 윗줄에 있습니다.",
  steps: [
    {
      move: squaresOf(MATE.line[0]),
      callout: "외통!",
      checked: "han",
      mate: true,
      note: "마가 장군을 불렀습니다. 한 궁은 비킬 곳도, 막을 기물도, 마를 잡을 기물도 없습니다.",
    },
  ],
};

const 한수쉼: Lesson = {
  id: "pass",
  title: "한수쉼",
  lines: [
    "내 차례에 아무 기물도 움직이지 않고 차례를 넘깁니다. 장군을 받았을 때는 쉴 수 없습니다.",
    "양쪽이 이어서 쉬면 판이 끝납니다.",
  ],
  board: START,
  note: "초 차례입니다.",
  steps: [
    { pass: "cho", callout: "한수쉼", note: "초가 쉬었습니다. 판은 그대로이고 차례만 한으로 넘어갑니다." },
    { move: ["e7", "e6"], note: "이제 한이 둡니다." },
  ],
  small: ["양쪽이 이어 쉬면 표준·현대 규칙은 점수로 가리고, 전통 규칙은 비깁니다."],
};

const 빅장: Lesson = {
  id: "facing",
  title: "빅장",
  lines: [
    "두 궁이 같은 세로줄에서 사이에 아무 기물 없이 마주 보는 상태입니다.",
    "받은 쪽이 궁을 비키거나 기물로 막지 않으면 판이 끝납니다.",
  ],
  board: { e2: "K", d1: "A", f1: "A", e9: "k", d10: "a", f10: "a", e5: "P" },
  note: "두 궁 사이에 초 졸 하나가 있습니다.",
  steps: [
    {
      move: ["e5", "d5"],
      callout: "빅장!",
      facing: true,
      note: "졸이 옆으로 비켜 두 궁이 마주 봅니다.",
    },
  ],
  small: [
    "끝난 뒤 결과는 대국 화면의 규칙마다 다릅니다. 표준은 점수로 가리고, 전통은 비기고, 현대(카카오)는 빅장이 없습니다.",
    "대한장기협회 점수제 대회는 양쪽 기물이 각 30점 미만일 때만 빅장을 부를 수 있습니다. 이 앱의 표준은 점수와 상관없이 부를 수 있습니다.",
  ],
};

const 덤과점수: Lesson = {
  id: "score",
  title: "덤과 점수",
  lines: [
    `초가 먼저 두는 대신 한이 덤 ${HAN_DEOM}점을 받습니다. 0.5 가 있어서 점수가 같아질 일이 없습니다.`,
    `판 위에 남은 내 기물 점수를 더합니다(궁은 빼고). 이 앱의 표준·현대 규칙은 양쪽 합 ${MOVE_LIMIT}수가 지나면 점수가 높은 쪽이 이깁니다.`,
  ],
  board: START,
  note: "처음 차림의 점수입니다.",
  steps: [],
  extra: "score",
  small: [`기물 점수: ${SCORE_LINE}`],
};

export const RULE_LESSONS: Lesson[] = [차림, 궁성, 장군, 멍군, 외통, 한수쉼, 빅장, 덤과점수];

// --- 용어 --------------------------------------------------------------------

/** 연장군: 차가 장군을 부르고, 궁이 비키자 또 부른다. */
const 연장군: Lesson = {
  id: "checks",
  title: "연장군",
  lines: ["장군을 잇달아 부르는 것입니다."],
  board: { d2: "K", e9: "k", a1: "R" },
  note: "초 차가 아래에 있습니다.",
  steps: [
    { move: ["a1", "a9"], callout: "장군!", checked: "han", note: "차가 한 궁의 가로줄로 올라가 장군을 부릅니다." },
    { move: ["e9", "e10"], checked: null, note: "궁이 위로 비켰습니다." },
    { move: ["a9", "a10"], callout: "장군!", checked: "han", note: "차가 따라 올라가 또 장군을 부릅니다." },
  ],
};

/** 양수겸장·뜰장이 같이 쓰는 판. 마가 비키면 뒤의 차가 열리고, 마도 궁을 노린다. */
const 겸장판: Board = { d2: "K", e9: "k", d10: "a", e4: "R", e7: "N" };
const 겸장수: [Square, Square] = ["e7", "g8"];

const 양수겸장: Lesson = {
  id: "double",
  title: "양수겸장",
  lines: ["기물 둘이 한꺼번에 장군을 부르는 것입니다. 둘 다 막아야 합니다."],
  board: 겸장판,
  note: "초 차 앞을 초 마가 막고 있습니다.",
  steps: [
    {
      move: 겸장수,
      callout: "장군!",
      checked: "han",
      note: "마가 비키면서 궁을 노리고, 뒤에 있던 차도 궁을 노립니다. 한쪽만 막아서는 풀리지 않습니다.",
    },
  ],
};

const 뜰장: Lesson = {
  id: "discovered",
  title: "뜰장",
  lines: ["앞의 기물이 비키면서 뒤의 기물이 장군을 부르는 수입니다."],
  board: 겸장판,
  note: "초 차 앞을 초 마가 막고 있습니다.",
  steps: [{ move: 겸장수, callout: "장군!", checked: "han", note: "마가 비키자 뒤에 있던 차가 궁을 노립니다." }],
};

const 귀: Lesson = {
  id: "corner",
  title: "귀",
  lines: ["궁성의 네 모서리입니다. 귀에서는 대각선으로 가운데까지만 갑니다."],
  board: { e2: "K" },
  marks: ["d1", "f1", "d3", "f3"],
  note: "점을 찍은 네 칸이 귀입니다.",
  steps: [],
};

const 면: Lesson = {
  id: "front",
  title: "면",
  lines: ["궁성 9자리 가운데 상대 쪽 줄의 가운데 자리입니다. 처음 궁 자리 바로 앞입니다."],
  board: { e2: "K" },
  marks: ["e3"],
  note: "점을 찍은 칸이 초의 면입니다.",
  steps: [],
};

const 멱: Lesson = {
  id: "block-leg",
  title: "멱",
  lines: ["기물이 가는 길을 막는 자리입니다. 마와 상은 멱이 막히면 그쪽으로 못 갑니다."],
  board: { c3: "N", c4: "P" },
  note: "마 바로 위를 졸이 막아 위로 가는 두 길이 막혔습니다.",
  steps: [
    { move: ["c4", "d4"], note: "졸이 비키자 멱이 풀렸습니다." },
    { move: ["c3", "b5"], note: "이제 마가 위로 갑니다." },
  ],
};

const 입궁: Lesson = {
  id: "enter",
  title: "입궁",
  lines: ["내 기물이 상대 궁성에 들어가는 것입니다."],
  board: { d2: "K", e9: "k", f10: "a", a8: "R" },
  note: "초 차가 한 궁성 옆줄에 있습니다.",
  steps: [{ move: ["a8", "d8"], note: "차가 한의 궁성으로 들어갔습니다." }],
};

const 대살: Lesson = {
  id: "trade",
  title: "대살",
  lines: ["서로 기물을 바꿔 잡는 것입니다."],
  board: { a1: "R", a10: "r", b8: "n" },
  note: "양쪽 차가 같은 세로줄에서 마주 봅니다.",
  steps: [
    { move: ["a1", "a10"], note: "초 차가 한 차를 잡습니다." },
    { move: ["b8", "a10"], note: "한 마가 초 차를 잡습니다. 차 하나씩을 바꿨습니다." },
  ],
};

const 초한: Lesson = {
  id: "sides",
  title: "초 · 한",
  lines: ["두 진영입니다. 초(초록)가 먼저 둡니다(선수). 한(빨강)이 나중에 둡니다(후수)."],
  board: START,
  note: "아래가 초, 위가 한입니다.",
  steps: [],
};

/** 판으로 보여 줄 것이 없는 말. 처음 차림을 두고 글만 바꾼다. */
const 글만 = (id: string, title: string, line: string): Lesson => ({
  id,
  title,
  lines: [line],
  board: START,
  note: "",
  steps: [],
});

/** 용어 목록. 대국 화면과 기보에서 먼저 만나는 말부터. 규칙 장면이 있으면 그것을 같이 쓴다. */
export const TERM_LESSONS: Lesson[] = [
  초한,
  장군,
  멍군,
  외통,
  연장군,
  양수겸장,
  뜰장,
  빅장,
  글만("draw", "빅", "비김입니다."),
  한수쉼,
  궁성,
  귀,
  면,
  멱,
  { ...차림, title: "차림" },
  글만("opening", "포진", "처음 몇 수 동안 기물을 앞으로 내어 진을 갖추는 것입니다. 포진 화면에서 판으로 볼 수 있습니다."),
  { ...덤과점수, title: "덤" },
  입궁,
  대살,
  글만("no-undo", "일수불퇴", "한 번 둔 수는 무를 수 없다는 규칙입니다. 이 앱은 무르기를 허용합니다."),
];
