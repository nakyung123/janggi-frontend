// 장기 AI — 화면 조립과 대국 흐름
//
// 판은 셋이다. 대국 탭의 두던 판(play*)과, 기보 탭에서 목록에서 골라 연 지난 판
// (openGame), 그 지난 판의 한 국면부터 AI 와 다시 두는 연습 판(practice). 아래의
// history·cursor 는 '지금 화면에 떠 있는 판' 이라 탭에 따라 셋 중 하나를 가리킨다. 두던 판은
// 대국 탭만 만지고, 기보 탭은 연 판을 읽기만 하고, 연습 판은 기보 탭의 연 판 자리에 선다.
//
// 여기서 하는 일
//   · 화면 고르기 — 메뉴 목록(screens.ts)의 화면 하나. 대국·기보는 여기서 그리고, 나머지는
//     목록에 적힌 컴포넌트를 헤더 아래에 세운다
//   · 두던 판 — 수 두기, 엔진 차례, 무르기, 새 대국·기권, 끝난 판을 기보 목록에 넣기
//   · 기보 탭 — 판 열기, 복기, 연습, 파일로 저장·불러오기
//   · 화면 — 왼쪽 메뉴(넓은 화면) / 헤더 / 판 칸(판, 폰에서는 위아래 대국자 카드) / 오른쪽 칸(대국자 카드,
//     판 조작 줄, 대국 패널 또는 복기·형세·기보)
//
// 규칙 판정은 엔진에 묻고(janggi/status.ts), 시계·복기·기보 목록 저장·판 크기 재기는
// hooks/ 에 있다.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Board } from "./components/board/Board";
import { BoardControls } from "./components/board/BoardControls";
import { PlayerCard } from "./components/board/PlayerCard";
import { ConfirmDialog } from "./components/common/ConfirmDialog";
import { FeedbackButton } from "./report/feedback";
import { track } from "./report/events";
import { EvalGraph } from "./components/games/EvalGraph";
import { GameBar } from "./components/games/GameBar";
import { GameList } from "./components/games/GameList";
import { PracticePanel } from "./components/games/PracticePanel";
import { ReviewPanel } from "./components/games/ReviewPanel";
import { AppHeader } from "./components/layout/AppHeader";
import { BootScreen } from "./components/layout/BootScreen";
import { NoticeDialog } from "./components/layout/NoticeDialog";
import { SideNav } from "./components/layout/SideNav";
import { UpdatesDialog } from "./components/layout/UpdatesDialog";
import { GameOverDialog } from "./components/play/GameOverDialog";
import { PlayPanel } from "./components/play/PlayPanel";

import { playMoveSound } from "./audio/sound";
import {
  ANALYSIS_LINES,
  DEFAULT_LEVEL_ID,
  DEFAULT_REVIEW_DEPTH_ID,
  ENGINE_MOVE_CAP_MS,
  HINT_LIMITS,
  LEVELS,
  MIN_THINK_MS,
  REVIEW_DEPTHS,
  levelById,
  limitsOf,
  reviewDepthById,
  reviewPlan,
} from "./engine/levels";
import type { EngineOptions, PositionRef, SearchLimits, Variant } from "./engine/types";
import { forgetIfMoved, isEnginePrefs, isVariant, positionKey } from "./engine/types";
import { useAnalysis, useEngine, useHint } from "./engine/useEngine";
import { useAnalysisBoard } from "./hooks/useAnalysisBoard";
import { useMistakes } from "./hooks/useMistakes";
import { useBoardFit } from "./hooks/useBoardFit";
import { useEndgame } from "./hooks/useEndgame";
import { useCoach } from "./hooks/useCoach";
import { useClockTicking, useGameClock } from "./hooks/useGameClock";
import { useKeyboard } from "./hooks/useKeyboard";
import { useNarrow } from "./hooks/useNarrow";
import { readStored, usePersisted, writeStored } from "./hooks/usePersisted";
import { useBoardTouch } from "./hooks/useBoardTouch";
import { useCallout } from "./hooks/useCallout";
import { useGames } from "./hooks/useGames";
import { usePractice } from "./hooks/usePractice";
import { useServerGames } from "./hooks/useServerGames";
import { useReview } from "./hooks/useReview";

import { RESIGN_ON_ABANDON_PLIES, newGameId, upsertGame } from "./janggi/archive";
import type { ArchivedGame, ArchivedResult } from "./janggi/archive";
import type { Position, Square } from "./janggi/board";
import { START_FEN, parseFen, toFen, undoTarget } from "./janggi/board";
import { CLOCK_PRESETS, DEFAULT_CLOCK_ID, clockPresetById, moveBudgetMs } from "./janggi/clock";
import type { HistoryEntry } from "./janggi/history";
import { hangulHistory, movesOf, nextEntry, startHistory } from "./janggi/history";
import { arrowOf, describeMove, splitMove } from "./janggi/notation";
import type { PieceChar, PieceType, Side } from "./janggi/pieces";
import { sideOf } from "./janggi/pieces";
import { repeatCandidate, withoutRepeat } from "./janggi/repetition";
import { GRADE_LABEL, bestArrowOf, canPracticeFrom } from "./janggi/review";
import type { SavedGame } from "./janggi/savedGame";
import { isSavedGame } from "./janggi/savedGame";
import { applySetup, detectSetup } from "./janggi/setups";
import type { Setup } from "./janggi/setups";
import {
  capturedPieces,
  gameStatus,
  outcomeMessage,
  outcomeOf,
  scoreBoard,
  sideTag,
  statusMessage,
  trailingPasses,
  variantRules,
} from "./janggi/status";
import type { Outcome } from "./janggi/status";

import { SCREENS, menuOf } from "./screens";
import type { ScreenId } from "./screens";

/** 메뉴 두 곳(폰 ☰ · 왼쪽 메뉴)이 그리는 목록. */
const MENU = menuOf(SCREENS);

/** 새 대국 확인 창이 묻는 것. 무엇이 달라지는지 한 줄과, 확인하면 두던 판이 기권패로 남는지. */
interface NewGameAsk {
  message: string;
  resign: boolean;
}

export default function App() {
  const { engine, status, progress, error } = useEngine();
  const [mode, setMode] = useState<ScreenId>("play");
  const screen = SCREENS.find((s) => s.id === mode);
  /** 목록에 적힌 컴포넌트로 서는 화면. 대국·기보면 null 이다(판은 여기서 그린다). */
  const Page = screen && "Component" in screen ? screen.Component : null;
  const narrow = useNarrow();

  // --- 두던 판 (대국 탭) --------------------------------------------------

  /** 새로고침 전에 두던 판. 한 수 이상 둔 판만 되살린다. */
  const savedGame = useMemo(() => {
    const g = readStored<SavedGame | null>("game", null, isSavedGame);
    // 예전 판은 기보 표기가 한자다(73卒63). 이 판이 끝나 목록에 들 때 한글 표기와 섞이지 않게.
    return g && g.history.length > 1 ? { ...g, history: hangulHistory(g.history) } : null;
  }, []);

  const [playHistory, setPlayHistory] = useState<HistoryEntry[]>(
    savedGame ? savedGame.history : startHistory(START_FEN)
  );
  const [playCursor, setPlayCursor] = useState(savedGame ? savedGame.cursor : 0);
  /** 이 판의 이름표. 끝난 판을 목록에 넣을 때 같은 판이면 한 줄로 바뀐다(upsertGame). */
  const [gameId, setGameId] = useState(() => savedGame?.id ?? newGameId());
  /** 기권한 쪽 */
  const [resigned, setResigned] = useState<Side | null>(savedGame ? savedGame.resigned : null);
  const [flipped, setFlipped] = usePersisted("flipped", false, (v) => typeof v === "boolean");
  /** 집어 든 기물의 자리 */
  const [selected, setSelected] = useState<Square | null>(null);
  /**
   * 화면 읽기 프로그램에 한 번 말하고 마는 알림. 4초 뒤 비운다. 화면에는 띄우지 않는다 -
   * 보이는 알림은 누른 자리에 있다(넣은 판의 카드, 목록 제목 아래 한 줄).
   * 떠 있는 알림은 오른쪽 칸의 무언가(복기 설명, 쪽 번호)를 가렸다.
   */
  const [notice, setNotice] = useState<string | null>(null);

  // --- 대국 설정 (브라우저에 남는다) ----------------------------------------
  // 남겨 둔 값이 지금 목록에 없으면(옛 급수·옛 시계 등) usePersisted 가 기본값으로 돌린다.

  const [mySide, setMySide] = usePersisted<Side>("mySide", "cho", (v) => v === "cho" || v === "han");
  const [levelId, setLevelId] = usePersisted(
    "levelId",
    DEFAULT_LEVEL_ID,
    (v) => typeof v === "string" && LEVELS.some((l) => l.id === v)
  );
  const [clockId, setClockId] = usePersisted(
    "clockId",
    DEFAULT_CLOCK_ID,
    (v) => typeof v === "string" && CLOCK_PRESETS.some((c) => c.id === v)
  );
  /** 엔진 설정. 화면에서 고르는 것은 규칙(variant)뿐이고 스레드·해시는 처음 값 그대로다. */
  const [prefs, setPrefs] = usePersisted<Omit<EngineOptions, "skill">>(
    "enginePrefs",
    {
      threads: Math.max(1, Math.min(navigator.hardwareConcurrency || 2, 4)),
      hashMb: 128,
      multiPV: 3,
      variant: "janggi",
    },
    isEnginePrefs
  );
  const level = levelById(levelId);
  /*
   * 목록 속 객체 그대로다(렌더마다 같은 참조). 엔진이 쓸 시간과 시계가 이 값을 의존성으로
   * 쥐고 있어서, 새 객체가 되면 탐색이 계속 다시 시작돼 엔진이 한 수도 못 둔다.
   */
  const clockSettings = clockPresetById(clockId);
  const clock = useGameClock(clockSettings, savedGame ? savedGame.flagged : null);
  const { clocks, flagged, clocksRef, commit: commitClock, reset: resetClocks } = clock;

  // --- 기보 탭 ----------------------------------------------------------

  const [reviewDepthId, setReviewDepthId] = usePersisted(
    "reviewDepthId",
    DEFAULT_REVIEW_DEPTH_ID,
    (v) => typeof v === "string" && REVIEW_DEPTHS.some((d) => d.id === v)
  );
  const review = useReview(engine);

  /*
   * 기보 탭이 들고 있던 것 일곱(목록·연 판·쪽·오류·방금 넣은 판·보는 수·뒤집기)과
   * 거기서 하는 일(열기·닫기·파일 넣고 빼기)을 한 훅에 모았다. 일곱이 늘 같이
   * 움직여서, 흩어 두면 그중 하나를 빠뜨리는 것이 버그가 된다.
   */
  const archive = useGames({
    active: mode === "games",
    busy: review.running,
    engine,
    variant: prefs.variant,
    onLoaded: setNotice,
  });
  const { games, setGames, openGame, listView } = archive;

  /*
   * 연습 - 복기한 판의 내 큰 실수 자리에서, 그 수를 두기 전 국면부터 AI 와 다시 둔다. 기보 탭의
   * 연 판 자리에서 두고, 대국 탭의 두던 판은 건드리지 않는다. 기보에 남기지 않는다(까닭은
   * usePractice 주석). 시작한 그 판을 열고 있을 때만 선다.
   */
  const practiceState = usePractice();
  const practice =
    practiceState.practice && openGame?.id === practiceState.practice.gameId
      ? practiceState.practice
      : null;

  /*
   * 로그인 상태와 "서버에도 남기기". 목록을 넘겨주면 바뀌는 것을 보고 알아서 올린다 -
   * 판이 끝나는 자리와 복기가 끝나는 자리에 각각 붙이지 않는 까닭은 그 훅 주석에 있다.
   */
  const server = useServerGames(games);

  // --- 지금 화면에 떠 있는 판 ---------------------------------------------

  /*
   * 복기가 도는 동안의 중간 결과. 지금 연 판의 것일 때만 쓴다.
   * 다 끝나기를 기다리지 않고 설명과 형세를 띄우려는 것이다 - 1차가 끝나면(기보 전체를
   * 가볍게 훑는 데 몇 초) 모든 수에 설명이 붙고, 2차가 고른 수를 갈아 끼운다.
   */
  const partial =
    review.partial && openGame && review.partial.gameId === openGame.id
      ? review.partial
      : null;

  const history = practice
    ? practice.history
    : openGame
      ? (partial?.history ?? openGame.history)
      : playHistory;
  const cursor = practice ? practice.cursor : openGame ? archive.cursor : playCursor;
  const setCursor = practice
    ? practiceState.setCursor
    : openGame
      ? archive.setCursor
      : setPlayCursor;
  /** 되짚을 수 있는 가장 앞 칸. 연습 판은 연습을 시작한 국면이다. */
  const first = practice ? practice.start : 0;
  /** 연 판의 복기. 연습 판을 두는 동안에는 복기 칸이 빠진다. */
  const reviewed = practice ? null : (openGame?.reviewed ?? partial?.reviewed ?? null);
  const boardFlipped = openGame ? archive.flipped : flipped;

  const entry = history[cursor];
  const position = useMemo(() => parseFen(entry.fen), [entry.fen]);
  /** 대국 탭의 판에 한 수라도 뒀는지. 시계·규칙 잠금·새 대국 확인이 본다. */
  const started = playHistory.length > 1;
  /**
   * 내가 이 판에 한 수라도 뒀는지. 쪽·급수 잠금이 본다. 판이 끝난 순간의 급수·쪽으로
   * 전적을 세므로(hooks/stats.ts), 두는 중에 바꾸지 못하게 한다.
   *
   * `started` 로 잠그지 않는다. 한을 잡으면 엔진이 판이 놓이자마자 첫 수를 두어서, 그것으로
   * 잠그면 한을 잡은 사람은 쪽·급수를 바꿀 틈이 없다. 무르기로 되감은 수도 기보에 남아
   * 있으면 센다 - 되감아서 잠금을 푸는 길을 두지 않는다.
   */
  const moved = playHistory.some((h, i) => i > 0 && h.mover === mySide);

  /*
   * 첫 수를 둔 것을 한 판에 한 번만 알린다.
   *
   * **판 번호로 기억하는 까닭** - `started` 만 보면 무르기로 첫 수를 되돌렸다가 다시 둘 때
   * 또 찍힌다. 그러면 '한 수라도 둔 사람' 수가 실제보다 많아지고, 하필 그 숫자가 우리가
   * 보려는 깔때기의 가운데 칸이다.
   *
   * **두던 판을 들고 들어온 사람은 처음부터 보낸 것으로 친다.** 그러지 않으면 쪽이 뜨는
   * 순간 `started` 가 이미 참이라 **수를 한 개도 안 뒀는데 찍힌다.** 2026-10-12 에 실제로
   * 그랬다 - 엔진이 1102ms 에 떴는데 첫 수가 126ms 로 찍혀 있었다. 엔진이 뜨기 전에 둘
   * 수는 없으니, 그 줄은 사람이 아니라 복구가 만든 것이다.
   *
   * 대가로 **이어서 두는 사람은 안 세어진다.** 그 대신 새 판을 시작하면(`gameId` 가
   * 바뀌면) 그때부터 정상으로 센다. 세려던 것이 "들어와서 수를 두나" 라서, 부풀리는
   * 쪽보다 덜 세는 쪽을 골랐다 - **깔때기는 과장되면 쓸모가 없다.**
   */
  const firstMoveSent = useRef<string | null>(savedGame ? gameId : null);
  useEffect(() => {
    if (!started || firstMoveSent.current === gameId) return;
    firstMoveSent.current = gameId;
    // 엔진이 뜬 시각과 같은 잣대(performance.now)를 쓴다. 빼면 '엔진이 뜨고 몇 초 만에
    // 첫 수를 뒀나' 가 나온다.
    track("first_move", { ms: Math.round(performance.now()), level: levelId, side: mySide });
    // gameId 와 started 만 본다. 급수·내 쪽을 넣으면 그것만 바뀌어도 다시 돈다.
  }, [started, gameId]);
  /** 연 판은 그 판을 둔 규칙으로 판정한다. 빅장·수 반복이 규칙마다 다르다. */
  const variant: Variant =
    openGame && isVariant(openGame.variant) ? openGame.variant : prefs.variant;

  /**
   * 엔진에 넘길 국면. FEN 만이 아니라 수순까지 준다 - 장군반복 금지·빅장은 '어떻게
   * 여기까지 왔는가' 를 봐야 판정된다.
   */
  const positionRef: PositionRef = useMemo(
    () => ({ startFen: history[0].fen, moves: movesOf(history.slice(0, cursor + 1)) }),
    [history, cursor]
  );

  // --- 엔진 차례 --------------------------------------------------------

  /** 엔진이 두는 쪽. 대국 탭의 판과 연습 판에서만 둔다. 지난 판은 읽기만 한다. */
  const engineSide: Side | null =
    mode === "play"
      ? (mySide === "cho" ? "han" : "cho")
      : practice
        ? (practice.mySide === "cho" ? "han" : "cho")
        : null;
  /** 기보 끝을 보고 있는지. 무르거나 되짚는 중에는 엔진이 두지 않는다(기보를 잘라먹지 않게). */
  const atTip = cursor === history.length - 1;
  const engineTurn = engineSide !== null && atTip && engineSide === position.turn;
  /** 엔진이 두는 급수. 연습 판은 그 판의 급수다(usePractice). */
  const engineLevel = practice ? levelById(practice.levelId) : level;

  /**
   * 엔진이 이번 수에 쓸 시간(ms). 0 이면 시계를 쓰지 않는다.
   * 차례가 바뀔 때 한 번만 정하고 그 수를 두는 동안은 붙잡아 둔다 - 200ms 마다 줄어드는
   * 시계를 탐색 한계에 그대로 물리면 한계가 계속 바뀌어 탐색이 처음부터 다시 시작된다.
   */
  const [moveBudget, setMoveBudget] = useState(0);
  useEffect(() => {
    // 시계는 대국 탭의 판에만 있다. 연습 판은 시간에 쫓기지 않는다.
    if (!clockSettings.enabled || !engineTurn || mode !== "play") {
      setMoveBudget(0);
      return;
    }
    setMoveBudget(Math.round(moveBudgetMs(clocksRef.current[position.turn], clockSettings)));
  }, [engineTurn, mode, position.turn, entry.fen, clockSettings, clocksRef]);

  /**
   * 엔진의 탐색량. 급수대로 노드를 걸고 시간 한계도 함께 건다. 엔진은 둘 중 먼저 닿는
   * 쪽에서 멈춘다. 시계를 껐어도 상한(ENGINE_MOVE_CAP_MS)은 둔다 - 높은 급수는 노드가
   * 수백만이라 상한이 없으면 한 수에 분 단위로 기다린다.
   */
  const searchLimits: SearchLimits = useMemo(
    () => ({ ...limitsOf(engineLevel), movetimeMs: moveBudget > 0 ? moveBudget : ENGINE_MOVE_CAP_MS }),
    [engineLevel, moveBudget]
  );

  /*
   * 분석판 - 국면을 만들고 둬 보며 AI 의 형세·추천 수를 본다. 엔진은 분석판 화면일 때만 넘긴다.
   * 엔진 설정(추천 수 개수·규칙)은 아래 options 가 화면에 따라 계산해 건다. 대국 탭으로 돌아오면
   * 같은 계산이 대국 값으로 돌아간다 - 분석판이 설정을 바꿔 놓고 되돌리는 일이 없다.
   */
  const analysis = useAnalysisBoard({
    engine: mode === "analysis" ? engine : null,
    engineStatus: status,
    playFen: playHistory[playCursor].fen,
    defaultVariant: prefs.variant,
  });

  /*
   * 끝내기·국면 연습 - 정해진 국면에서 AI 와 이어 둔다. 분석판과 같은 길이다: 엔진은 그 화면일 때만
   * 넘기고, 엔진 설정은 아래 options 가 그 국면의 규칙으로 계산한다. AI 와 힌트는 실력 20 으로 두는데,
   * 대국 탭이 아니면 options 가 이미 20 이다. 기보 목록에 넣지 않는다(hooks/useEndgame 머리 주석).
   */
  const endgameGroup = mode === "endgame" ? "endgame" : mode === "positions" ? "middle" : null;
  const endgame = useEndgame({
    engine: endgameGroup ? engine : null,
    engineStatus: status,
    group: endgameGroup,
  });

  /*
   * 내 실수 문제 - 복기한 판의 내 큰 실수 자리에서 한 수를 찾는다. 분석판과 같이 엔진은 이 화면일 때만
   * 넘기고, 규칙(그 판의 규칙)은 아래 options 가 건다. [기보에서 보기]는 그 판을 그 수에 연다.
   */
  const mistakes = useMistakes({
    engine: mode === "mistakes" ? engine : null,
    engineStatus: status,
    active: mode === "mistakes",
    games,
    onOpenGame: (id, at) => {
      기기에서열기(id);
      archive.setCursor(at);
    },
  });

  /*
   * 코치 대국 - AI 와 한 판을 두며 내 수마다 등급을 본다. 엔진은 이 화면일 때만 넘기고, 규칙은 대국 화면의 규칙이다.
   * 실력은 AI 가 둘 차례(aiSearching)에만 그 판의 급수이고, 내 수를 재는 동안은 20 이다(아래 options).
   * 기보 목록·전적에 넣지 않는다(hooks/useCoach 머리 주석).
   */
  const coach = useCoach({
    engine: mode === "coach" ? engine : null,
    engineStatus: status,
    active: mode === "coach",
    variant: prefs.variant,
  });

  const options: EngineOptions = useMemo(
    () => ({
      ...prefs,
      variant:
        mode === "coach"
          ? coach.variant
          : mode === "analysis"
          ? analysis.variant
          : endgameGroup
            ? endgame.variant
            : mode === "mistakes" && mistakes.variant
              ? mistakes.variant
              : variant,
      // 엔진은 제 수 하나만 고른다. 후보를 넓게 보면 느려질 뿐이다. 분석판은 추천 수 셋을 보인다.
      multiPV: mode === "analysis" ? ANALYSIS_LINES : 1,
      // 제 차례가 아니면 가장 센 값이다. 합법수·장군만 물을 때는 실력이 상관없고, 힌트(useHint)는
      // 이 값으로 찾는다 - 상대 급수의 세기로 찾으면 일부러 고른 나쁜 수를 가르친다.
      // 코치 대국은 화면이 대국 탭이 아니라 engineTurn 이 늘 거짓이다. 그래서 코치를 먼저 본다.
      skill:
        mode === "coach"
          ? coach.aiSearching
            ? levelById(coach.levelId).skill
            : 20
          : engineTurn
            ? engineLevel.skill
            : 20,
    }),
    [
      prefs, variant, engineTurn, engineLevel.skill, mode, analysis.variant, endgameGroup, endgame.variant,
      mistakes.variant, coach.variant, coach.aiSearching, coach.levelId,
    ]
  );

  /** 탐색을 다시 걸어야 하는지 가리는 열쇠. 이 값이 바뀔 때만 useAnalysis 가 새로 묻는다. */
  const optionsKey = useMemo(
    () =>
      [
        options.threads,
        options.hashMb,
        options.multiPV,
        options.skill,
        options.variant,
        searchLimits.depth,
        searchLimits.movetimeMs,
        searchLimits.nodes,
        searchLimits.infinite,
        engineTurn,
      ].join("|"),
    [options, searchLimits, engineTurn]
  );

  // 복기가 도는 동안에는 엔진을 복기에 내준다. 엔진은 하나라 둘이 나눠 쓸 수 없다.
  useEffect(() => {
    if (engine && !review.running) void engine.setOptions(options);
  }, [engine, options, review.running]);

  /**
   * 현대(카카오) 규칙에서 세 번째로 같은 수가 될 수. 두는 판에서만 본다(연 판은 이미 둔 것이다).
   * 연습 판도 두는 판이다. 그 판의 앞 수순을 들고 시작하므로 앞에서 이어진 되풀이도 센다.
   */
  const repeating = (mode === "play" || practice !== null) && variant === "janggimodern";
  const repeat = useMemo(
    () => (repeating ? repeatCandidate(positionRef.startFen, positionRef.moves) : null),
    [repeating, positionRef]
  );

  /*
   * 국면마다 엔진에 합법수·장군을 묻고(probed 가 되면 답이 온 것), 엔진 차례면 둘 수를
   * 찾는다(snapshot.bestmove). 되풀이로 막힌 수(banned)가 있으면 그 수를 빼고 찾는다.
   */
  const { snapshot, legal, checkers, banned, probed } = useAnalysis(
    engine,
    positionRef,
    !review.running && engineTurn,
    searchLimits,
    optionsKey,
    repeat
  );
  /** 실제로 둘 수 있는 수. 판이 끝났는지(gameStatus)는 빼기 전의 legal 로 본다. */
  const playable = useMemo(() => withoutRepeat(legal, banned), [legal, banned]);

  /*
   * 힌트 - 내 차례에 누르면 이 국면에서 둘 수를 한 번 찾는다. 판에는 복기의 'AI의 수' 와
   * 같은 파란 화살표로, 대국 칸 제목 줄에는 기보 표기로 보인다. 쓴 것은 어디에도 적지 않고,
   * 힌트를 쓴 판도 평소대로 센다(무른 판과 같은 기준, 2026-11-02 사용자 결정).
   */
  const hint = useHint(engine, positionRef, HINT_LIMITS);

  // --- 판정 ------------------------------------------------------------

  const { pointsRule, bikjangRule } = variantRules(variant);
  const passesInRow = useMemo(() => trailingPasses(positionRef.moves), [positionRef]);
  const gstatus = useMemo(
    () =>
      gameStatus({
        position,
        legal,
        checkers,
        ready: probed,
        // 지금 보고 있는 국면까지 둔 수. history[0] 이 시작 국면이다.
        plies: cursor,
        pointsRule,
        bikjangRule,
        passesInRow,
      }),
    [position, legal, checkers, probed, cursor, pointsRule, bikjangRule, passesInRow]
  );

  /**
   * 대국 탭의 판이 지금 보고 있는 국면에서 끝났는지, 끝났다면 어떻게(outcomeOf).
   * 기보 탭에서는 null 이다 - 그때 gstatus 는 연 판의 것이고 기권·시간패는 두던 판의
   * 것이라 섞으면 안 된다.
   */
  const outcome = useMemo(
    () => (mode === "play" ? outcomeOf(gstatus, resigned, flagged) : null),
    [mode, gstatus, resigned, flagged]
  );
  const over = outcome !== null;

  /**
   * 기보 탭에서 연 판의 결과. 마지막 수에 가 있을 때만 적는다 - 중간 국면에 "기권패" 가
   * 붙어 있으면 그 국면에서 기권한 것처럼 읽힌다. 중단한 판은 적을 결과가 없다.
   */
  const viewOutcome: Outcome | null = useMemo(() => {
    if (!openGame || practice || !atTip) return null;
    const { kind, winner } = openGame.result;
    if (kind === "abandoned") return null;
    return { kind, winner };
  }, [openGame, practice, atTip]);

  /**
   * 연습 판이 지금 보는 국면에서 끝났는지. 기권·시간패가 없어 국면 판정만 본다. 기보 목록에
   * 넣는 길(아래)은 대국 탭의 결과(outcome)만 보므로 연습 판은 끝나도 목록에 들지 않는다.
   */
  const practiceOutcome = useMemo(
    () => (practice ? outcomeOf(gstatus, null, null) : null),
    [practice, gstatus]
  );

  /** 대국자 카드와 화면 읽기에 알릴 결과. 있으면 두 카드를 다 눌러 둔다(둘 차례가 없다). */
  const shownOutcome = mode === "play" ? outcome : practice ? practiceOutcome : viewOutcome;
  const showOver = shownOutcome !== null;

  // 수를 둘 때마다 두던 판을 남긴다(savedGame.ts). 시계는 넣지 않는다.
  useEffect(() => {
    writeStored("game", {
      id: gameId,
      history: playHistory,
      cursor: playCursor,
      resigned,
      flagged,
    } satisfies SavedGame);
  }, [gameId, playHistory, playCursor, resigned, flagged]);

  // 판이 끝나면 집어 든 기물을 놓는다. 선택 링과 갈 곳 점이 남아 있으면 아직 둘 수 있는 것처럼 보인다.
  useEffect(() => {
    if (showOver) setSelected(null);
  }, [showOver]);

  // --- 끝난 판을 기보 목록에 ----------------------------------------------

  /** 대국 탭의 판을 기보 목록에 넣을 모양으로. */
  const archiveOf = useCallback(
    (result: ArchivedResult): ArchivedGame => ({
      id: gameId,
      endedAt: Date.now(),
      mySide,
      levelId,
      levelName: level.name,
      variant: prefs.variant,
      result,
      history: playHistory,
      reviewed: null,
    }),
    [gameId, mySide, levelId, level.name, prefs.variant, playHistory]
  );

  /*
   * 판이 끝나면 기보 목록에 넣고, 방금 끝났으면 결과 창을 띄운다.
   *
   * '방금 끝났는지' 는 목록이 답한다. 같은 결과로 이미 들어 있으면 본 판이라 창을
   * 띄우지 않는다 - 새로고침하거나 탭을 오갈 때마다 아는 결과가 다시 뜨지 않게.
   */
  const [resultOpen, setResultOpen] = useState(false);
  useEffect(() => {
    if (!outcome || playHistory.length < 2) return;
    const prev = games.find((g) => g.id === gameId);
    const sameResult =
      prev !== undefined &&
      prev.result.kind === outcome.kind &&
      prev.result.winner === outcome.winner;
    if (sameResult && prev.history.length === playHistory.length) return;
    setGames((list) => upsertGame(list, archiveOf(outcome)));
    if (!sameResult) {
      setResultOpen(true);
      // 여기가 '방금 끝났다' 다. 위에서 이미 본 판을 걸러냈으므로 한 판에 한 번만 찍힌다.
      track("game_end", {
        kind: outcome.kind,
        won: outcome.winner === mySide,
        moves: playHistory.length - 1,
        level: levelId,
      });
    }
  }, [outcome, games, gameId, playHistory, archiveOf, setGames]);

  /**
   * 대국 탭의 판이 끝났는지 - 지금 보는 국면이 아니라 판 전체로. 판·무르기·설정 잠금과
   * 새 대국의 '중단' 기록·확인 문구가 본다.
   *
   * over 는 보고 있는 국면의 판정이라, 외통으로 끝난 판을 '이전' 으로 되짚으면 false 가
   * 된다. 그래서 끝나는 순간 목록에 들어간 결과가 있고 수순이 그대로면 끝난 판으로 친다.
   * 끝난 판은 잠겨서 수순이 바뀌지 않으므로 새 대국을 누를 때까지 끝난 판으로 남는다.
   */
  const archivedSelf = games.find((g) => g.id === gameId);
  const ended =
    over ||
    (archivedSelf !== undefined &&
      archivedSelf.result.kind !== "abandoned" &&
      archivedSelf.history.length === playHistory.length);

  // --- 장군·멍군·빅장 외치기 ------------------------------------------------

  /*
   * 방금 둔 수로 장군·멍군·빅장이 걸렸으면 판 가운데에 한 번 외친다. 어느 국면에서
   * 외쳤는지와 앞 국면이 장군이었는지를 기억해야 해서 따로 뒀다(useCallout).
   */
  const practicing = practice !== null;
  const callouts = useCallout({
    active: mode === "play" || practicing,
    probed,
    checkers,
    cursor,
    kind: gstatus.kind,
  });

  // --- 수 두기 ----------------------------------------------------------

  /** 둘 차례인 쪽. 시계가 이 쪽의 시간을 깎는다. */
  const mover = position.turn;

  /**
   * 방금 둔 수가 날아가는 모양(Board 의 flyMove). ply 는 그 수로 생긴 국면 번호라,
   * 무르거나 되짚어 다른 국면을 보고 있으면 날지 않는다.
   */
  const [fly, setFly] = useState<{
    from: Square;
    to: Square;
    captured?: PieceChar;
    ply: number;
    /** 날 때마다 다른 값. 무르고 같은 번호의 국면을 다시 둬도 새로 난다. */
    key: number;
  } | null>(null);

  /**
   * 한 수를 둔다. 사람의 수도 엔진의 수도 여기를 지난다. from === to 는 한수쉼.
   * animate 가 false 면 날리지 않는다(끌어서 둔 수는 이미 손으로 옮겼다).
   * 되짚던 자리에서 두면 그 뒤의 수는 버리고 새로 잇는다. 연습 판의 수는 연습 판에 두고,
   * 시계는 대국 탭의 판에만 있다.
   */
  const practicePush = practiceState.push;
  const pushMove = useCallback(
    (from: Square, to: Square, animate = true) => {
      // 소리는 판을 고치기 전에 낸다 - 잡는 수인지 지금 판에서 본다.
      playMoveSound(from !== to && position.board[to] ? "capture" : "move");
      setFly(
        animate && from !== to
          ? { from, to, captured: position.board[to], ply: cursor + 1, key: Date.now() }
          : null
      );
      callouts.justMoved(cursor + 1);
      setSelected(null);
      if (practicing) {
        practicePush(from, to);
        return;
      }
      setPlayHistory((prev) => {
        const base = prev.slice(0, cursor + 1);
        return [...base, nextEntry(base[base.length - 1].fen, from, to)];
      });
      setPlayCursor((c) => c + 1);
      commitClock(mover);
    },
    [cursor, mover, position.board, commitClock, callouts, practicing, practicePush]
  );

  // --- 시계 ------------------------------------------------------------

  /**
   * 시계가 도는지. 첫 수가 놓여야 돈다(급수·상차림을 고르는 동안 깎이지 않게). 되짚는
   * 중(기보 끝이 아님)·끝난 뒤·기보 탭에 가 있는 동안에는 선다.
   */
  const clockRunning = clockSettings.enabled && mode === "play" && started && atTip && !over;
  // 초읽기 소리는 내 차례에만 - 엔진은 시간에 쫓기지 않고, 소리는 사람에게 하는 말이다.
  useClockTicking(clock, clockRunning, mover, !engineTurn && mover === mySide ? mySide : null);

  // --- 엔진이 두기 --------------------------------------------------------

  /** 엔진이 이미 둔 국면의 열쇠. 같은 국면에서 두 번 두지 않게(forgetIfMoved 주석). */
  const playedFor = useRef<string | null>(null);
  useEffect(() => {
    const key = positionKey(positionRef);
    // 국면을 벗어났으면 기억을 버린다. 안 버리면 무르고 같은 수를 다시 뒀을 때 엔진이 영영 두지 않는다.
    playedFor.current = forgetIfMoved(playedFor.current, key);

    // 대국 탭의 판이든 연습 판이든, 지금 국면에서 끝났으면 두지 않는다.
    if (!engineTurn || showOver) return;
    if (!snapshot || snapshot.running || !snapshot.bestmove) return;
    if (playedFor.current === key) return;
    /*
     * 막힌 수를 빼고 찾게 했으므로 나오지 않아야 한다. 그래도 나오면 두지 않는다. 규칙을
     * 어긴 수를 두거나 판이 멈추는 것보다, 둘 수 있는 첫 수(한수쉼은 맨 뒤)를 두는 편이 낫다.
     */
    const answer =
      snapshot.bestmove === banned
        ? [...playable].sort((a, b) => Number(arrowOf(a) === null) - Number(arrowOf(b) === null))[0]
        : snapshot.bestmove;
    const { from, to } = splitMove(answer ?? "");
    if (!from || !to) return;

    // 약한 급수는 2천 노드만 보고 끝나 눈 깜짝할 새에 둔다. 최소한의 뜸(MIN_THINK_MS)을 들인다.
    const timer = window.setTimeout(() => {
      playedFor.current = key;
      pushMove(from, to);
    }, MIN_THINK_MS);
    return () => window.clearTimeout(timer);
  }, [engineTurn, snapshot, positionRef, pushMove, showOver, banned, playable]);

  // --- 기보 오가기 --------------------------------------------------------

  /*
   * 기보를 오간다. 한 칸만 움직일 때는 기물이 날아간다.
   *
   * 예전에는 되짚어 볼 때 기물이 순간이동했다. 한 수씩 짚어 보는 것이 복기의 전부인데,
   * 무엇이 어디서 어디로 갔는지를 눈이 따라가지 못해 매번 두 판을 머릿속에서 비교해야
   * 했다. 날려 주면 그 일을 눈이 한다.
   *
   * 두 칸 이상(처음·끝·무르기·슬라이더로 멀리)은 날리지 않는다. 지나친 수를 다 건너뛰는
   * 것이라 날릴 '한 수' 가 없고, 한 수만 날리면 나머지가 순간이동한 것처럼 보여 오히려
   * 거짓말이 된다.
   *
   * 연습 판은 연습을 시작한 국면(first) 앞으로 가지 않는다.
   */
  const goTo = useCallback(
    (i: number) => {
      const next = Math.max(first, Math.min(history.length - 1, i));
      if (next === cursor) return;
      setSelected(null);

      // 앞으로 한 칸이면 그 수를, 뒤로 한 칸이면 그 수를 거꾸로 날린다.
      const step = next === cursor + 1 ? history[next].move : null;
      const back = next === cursor - 1 ? history[cursor].move : null;
      const mv = step ?? back;
      const { from, to } = mv ? splitMove(mv) : { from: "", to: "" };
      setFly(
        from && to && from !== to
          ? {
              from: (step ? from : to) as Square,
              to: (step ? to : from) as Square,
              // 앞으로 갈 때 잡힌 기물은 날아오는 동안 제자리에 남는다.
              captured: step ? parseFen(history[cursor].fen).board[to] : undefined,
              ply: next,
              key: Date.now(),
            }
          : null
      );
      setCursor(next);
    },
    [cursor, first, history, setCursor]
  );

  /**
   * 대국의 무르기. 내 차례가 나올 때까지(보통 내 수 + 엔진 응수 두 칸) 되감는다.
   * 한 칸만 되감으면 엔진 차례에 멈추는데, 기보 끝이 아니라 엔진이 두지 않아서 판이
   * 조용히 멈춘 것처럼 보인다. 기보 탭과 끝난 판의 '이전' 은 한 칸씩(goTo)이다.
   * 연습 판도 같고, 연습을 시작한 국면 앞으로는 연습 판의 setCursor 가 막는다.
   */
  const undoSide = practice ? practice.mySide : mySide;
  const undoMove = useCallback(() => {
    setSelected(null);
    setCursor((c) =>
      undoTarget(
        history.map((h) => h.fen),
        c,
        undoSide
      )
    );
  }, [undoSide, history, setCursor]);

  const flip = useCallback(
    () => (openGame ? archive.flip() : setFlipped((f) => !f)),
    [openGame, archive, setFlipped]
  );

  // --- 판 만지기 ----------------------------------------------------------

  /**
   * 판을 만질 수 있는지. 대국 탭에서 내 차례에만, 판이 끝나기 전까지. 기보 탭은 읽기만 한다.
   * over 가 아니라 ended 를 본다 - 끝난 판을 앞 국면으로 되짚어도 잠겨 있어야 한다.
   *
   * 연습 판은 지금 국면에서 끝나지 않았으면 내 차례에 만진다. 끝난 연습 판을 무르고 다시 두는
   * 것은 막지 않는다 - 연습이라 다른 수를 둬 보는 것이 쓸모다.
   */
  const canTouchBoard = practice
    ? practiceOutcome === null && !engineTurn
    : mode === "play" && !ended && !engineTurn;

  /**
   * 힌트를 찾을 수 있는지. 둘 수 있는 국면이고 내 차례여야 하며, 찾는 중이거나 이미 찾았으면 잠근다.
   *
   * 내 차례는 따로 본다. canTouchBoard 는 기보 끝의 엔진 차례만 막아서, 무르고 [다시]로 간 국면은
   * 엔진 쪽 차례여도 참이다. 그 국면에서 찾으면 상대 기물의 수를 'AI의 수' 로 보인다.
   *
   * 그 국면의 합법수를 받기 전에도 잠근다. 엔진은 일을 줄 세워 하는데, 엔진이 둔 직후에는
   * 설정을 내 차례 것(실력 20)으로 바꾸는 일이 합법수 묻기보다 먼저 줄에 선다. 합법수가 왔으면
   * 설정도 바뀌어 있다 - 그 전에 누르면 힌트가 상대 급수의 세기로 찾아질 수 있다.
   */
  const canHint =
    canTouchBoard && position.turn !== engineSide && probed && !hint.searching && hint.move === null;

  /** 집고·끌고·한수쉼. 엔진이 알려 준 합법수를 '이 기물은 어디로 가나' 로 바꾼다. */
  const touch = useBoardTouch({
    legal: playable,
    banned,
    onBanned: () => {
      callouts.say("반복 금지");
      setNotice("같은 수를 세 번 되풀이할 수 없습니다. 다른 수를 두세요.");
    },
    position,
    selected,
    setSelected,
    canTouch: canTouchBoard,
    pushMove,
  });

  // --- 판 새로 놓기 -------------------------------------------------------

  /** 날던 수·외친 말·장군 기억을 버린다. 판을 새로 놓으면 국면 번호가 다시 0부터다. */
  const forgetMoves = () => {
    setFly(null);
    callouts.forget();
  };

  /** 상차림을 바꾸면 그 판을 새 시작 국면으로 삼는다. 첫 수를 두기 전에만 된다. */
  const startFrom = (next: Position) => {
    setPlayHistory(startHistory(toFen(next)));
    setPlayCursor(0);
    setSelected(null);
    setResigned(null);
    resetClocks();
    forgetMoves();
  };

  /**
   * 새 대국을 누르면 두던 판이 기권패로 남는지. 끝나지 않았고 기보가 기준 수 이상이면 남는다
   * (archive.ts 의 RESIGN_ON_ABANDON_PLIES).
   */
  const abandonIsResign = !ended && playHistory.length - 1 >= RESIGN_ON_ABANDON_PLIES;

  /** 새 대국 확인 창에 적을 한 줄과, 확인하면 두던 판이 기권패로 남는지. 지금 판으로 센다. */
  const newGameAsk = (): NewGameAsk => ({
    resign: abandonIsResign,
    message: !started
      ? "판을 처음 모양으로 다시 놓습니다."
      : ended
        ? "끝난 판은 기보 목록에서 다시 볼 수 있습니다."
        : abandonIsResign
          ? "두던 판은 기권패로 기보 목록에 남습니다."
          : "두던 판은 사라집니다. 기보 목록에는 끝난 판만 남습니다.",
  });

  /**
   * 새 대국. 시작 국면(상차림 포함)은 그대로 두고 수만 지운다.
   *
   * 짧게 두다 만 판은 남기지 않는다. 한동안 '중단' 으로 목록에 넣었는데(끝난 판은 끝날 때
   * 이미 들어간다), 목록이 '기보' 인 이상 거기 선 것은 다 둔 판으로 읽힌다. 몇 수 두다 만
   * 판이 섞여 서면 끝난 판을 골라내기가 오히려 어렵다. 파일에서 불러온 끝나지 않은 기보는
   * 그대로 '중단' 으로 든다 - 그건 사람이 일부러 가져온 것이다.
   *
   * **오래 둔 판은 기권패로 남긴다**(resign, 확인 창이 정해 넘긴다). 지는 판을 버리면 전적에서
   * 빠져 점수가 높게 나온다. 기권 단추와 같은 모양으로 넣고, 로그인했으면 다른 판처럼 서버에
   * 올라간다. 결과 창은 띄우지 않고 game_end 도 보내지 않는다 - 사람은 방금 확인 창에서
   * 골랐고, game_end 는 '판이 끝나 결과 창이 뜬 판' 만 세어 왔다. 여기서 보내면 쌓인 기록과
   * 뜻이 달라진다. 어느 쪽이든 새 대국을 묻는 창이 미리 말한다.
   */
  const newGame = (resign: boolean) => {
    if (resign) {
      const winner: Side = mySide === "cho" ? "han" : "cho";
      setGames((list) => upsertGame(list, archiveOf({ kind: "resign", winner })));
    }

    /*
     * **세션의 첫 판은 여기를 지나지 않는다.** 앱이 뜨면 판이 이미 놓여 있어서 '시작'
     * 이라는 순간이 없다. 그래서 이것은 "판을 시작했다" 가 아니라 **"한 판 더 뒀다"** 다.
     * 깔때기에서는 app_open·engine_ready 가 그 자리를 맡는다.
     */
    track("game_start", { level: levelId, side: mySide, clock: clockId, variant: prefs.variant });

    const base = parseFen(playHistory[0].fen);
    setPlayHistory(startHistory(toFen({ ...base, turn: "cho", halfmove: 0, fullmove: 1 })));
    setPlayCursor(0);
    setGameId(newGameId());
    setSelected(null);
    setResigned(null);
    resetClocks();
    forgetMoves();
    playedFor.current = null;
  };

  const resign = () => setResigned(mySide);

  // --- 연습 판 -----------------------------------------------------------

  /**
   * 지금 보는 수(복기한 판의 내 큰 실수)를 두기 전 국면부터 연습을 시작한다. AI 급수는 그
   * 판의 급수이고, 사다리에 없으면(불러온 기보) 대국 탭의 급수다.
   */
  const startPractice = () => {
    if (!openGame || review.running) return;
    practiceState.start(openGame, cursor, levelId);
    setSelected(null);
    forgetMoves();
  };

  /** 연습 판을 연습을 시작한 국면으로 되돌린다. */
  const restartPractice = () => {
    practiceState.restart();
    setSelected(null);
    forgetMoves();
  };

  /** 연습을 끝낸다. 연 판은 복기에서 보던 수(연습을 시작한 수)로 돌아온다. */
  const stopPractice = () => {
    if (!practiceState.practice) return;
    practiceState.stop();
    setSelected(null);
    forgetMoves();
  };

  /**
   * 판을 끝내는 두 동작(새 대국·기권)은 확인 창으로 한 번 더 묻는다.
   *
   * 새 대국 창은 연 때의 글과 판단(newGameAsk)을 쥐고 그대로 보인다. 창이 열린 동안에도 엔진은
   * 두므로, 9수째에 "사라집니다" 로 연 창이 엔진의 열째 수로 기권패가 될 수 있다. 확인을 누른
   * 때 다시 세어 기권패로 남는지가 창에 적힌 것과 다르면, 판을 넘기지 않고 바뀐 글로 다시
   * 묻는다(changed). 창이 열린 동안 판이 끝난 때(엔진의 외통 등)도 같다 - 끝난 판의 결과를
   * 기권패로 덮지 않는다.
   */
  const [asking, setAsking] = useState<
    ({ kind: "new"; changed: boolean } & NewGameAsk) | { kind: "resign" } | null
  >(null);

  /** 메뉴의 '업데이트 내역' 으로 여는 창. 두던 판은 그대로 있다. */
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);

  // --- 탭 오가기 ----------------------------------------------------------

  /**
   * 탭을 옮긴다. 기보 탭은 늘 목록의 첫 쪽(가장 최근 판)에서 시작한다. 복기가 도는
   * 동안에는 엔진을 복기가 쥐고 있으므로 옮기지 않는다. 연습 판은 끝난다.
   */
  const goMode = useCallback(
    (next: ScreenId) => {
      if (review.running) return;
      setMode(next);
      archive.reset();
      setSelected(null);
      // 탭을 옮기면 판이 통째로 바뀐다. 남아 있던 '날아가는 수' 가 새 판에서 같은 국면
      // 번호를 만나 엉뚱하게 날지 않도록 지운다.
      setFly(null);
      // 연습 판의 장군 기억(국면 번호마다)이 대국 탭의 판 번호와 섞이지 않게 같이 버린다.
      if (practiceState.practice) {
        practiceState.stop();
        callouts.forget();
      }
    },
    [review.running, archive, practiceState, callouts]
  );

  /** 기기에 있는 판을 연다. 목록 쪽 일은 훅이 하고, 판 바깥의 뒷정리만 여기 남는다. */
  const 기기에서열기 = (id: string) => {
    if (!archive.open(id)) return;
    stopPractice();
    setMode("games");
    setSelected(null);
    setFly(null);
    review.clearError();
  };

  /**
   * 받아 온 판을 **다음 그림에서** 연다.
   *
   * 받자마자 바로 열 수 없다. 목록에 넣는 것은 한 박자 뒤에 반영되므로, 그 자리에서
   * 열려고 하면 "그런 판 없다" 가 되고, 다시 받으러 가면 **끝없이 받는다.** 실제로
   * 그렇게 돌다가 서버의 분당 한도에 걸려 멈췄다(2026-10-14, 로컬 확인).
   */
  const [받고열판, set받고열판] = useState<string | null>(null);

  useEffect(() => {
    if (받고열판 === null) return;
    if (!games.some((g) => g.id === 받고열판)) return;
    기기에서열기(받고열판);
    set받고열판(null);
    // 기기에서열기 는 렌더마다 새로 만들어지지만 하는 일은 같다. 목록에 들어온 것만 본다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [받고열판, games]);

  /**
   * 기보 탭에서 한 판을 연다.
   *
   * **다른 기기에서 둔 판은 먼저 받아 온다.** 받은 판은 이 기기의 목록에 들어가므로
   * 그다음부터는 여기 있던 판과 똑같이 돈다 - 되짚기·복기·파일 저장이 갈라지지 않는다.
   */
  const openArchived = (id: string) => {
    const 줄 = server.rows.find((r) => r.id === id);
    if (줄 && !줄.local && 줄.serverId !== null) {
      void server.pull(줄.serverId).then((game) => {
        if (!game) return;
        setGames((list) => upsertGame(list, game));
        set받고열판(game.id);
      });
      return;
    }
    기기에서열기(id);
  };

  /**
   * 판이 서 있는지. 엔진이 뜨기 전에는 판 자리에 로딩 화면이 서고, 목록 화면·기보 목록에는
   * 판이 없다.
   */
  const onBoard = status === "ready" && !listView && !Page;

  useKeyboard(
    useMemo(
      () => ({
        prev: () => goTo(cursor - 1),
        next: () => goTo(cursor + 1),
        first: () => goTo(0),
        last: () => goTo(history.length - 1),
        flip,
      }),
      [cursor, goTo, history.length, flip]
    ),
    // 창이 떠 있거나 판이 없는 화면(로딩·목록·메뉴의 다른 화면)·복기 중에는 키를 가로채지 않는다.
    onBoard && !review.running && asking === null && !resultOpen
  );

  // --- 복기 -------------------------------------------------------------

  /**
   * 연 판을 복기하고, 얻은 평가치·등급을 목록의 그 판에 남긴다(다시 열 때 또 돌리지 않게).
   * 중간에 멈춘 복기는 남기지 않는다 - 그 판은 복기 전(또는 지난 복기) 그대로다.
   */
  const startReview = async () => {
    const game = openGame;
    if (!game) return;
    const run = await review.start(
      game,
      { ...prefs, variant, multiPV: 1, skill: 20 },
      reviewPlan(reviewDepthById(reviewDepthId), game.history.length - 1)
    );
    if (!run?.complete) return;
    setGames((list) =>
      list.map((g) => (g.id === game.id ? { ...g, history: run.history, reviewed: run.reviewed } : g))
    );
    setNotice("복기가 끝났습니다.");
  };

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  // --- 판 위 표시 ---------------------------------------------------------

  const currentReview = useMemo(
    () => reviewed?.find((r) => r.index === cursor) ?? null,
    [reviewed, cursor]
  );
  /**
   * 판의 파란 화살표 - AI 가 고른 수. 복기한 판에서는 고른 수 대신 뒀어야 할 수, 대국 중과
   * 연습 판에서는 힌트. 둘이 한 판에 같이 서는 일은 없다(힌트는 지난 판을 볼 때 없다).
   */
  const bestArrow = openGame && !practice ? bestArrowOf(currentReview) : arrowOf(hint.move);

  /** 판 위 등급 표. 복기한 판에서 지금 보는 수가 아쉬운 수·큰 실수일 때만, 그 수가 도착한 자리에. */
  const gradeBadge = useMemo(() => {
    if (!currentReview || (currentReview.grade !== "inaccuracy" && currentReview.grade !== "blunder")) return null;
    const to = /^[a-i]\d+([a-i]\d+)$/.exec(history[cursor]?.move ?? "")?.[1];
    if (!to) return null;
    return { square: to, text: GRADE_LABEL[currentReview.grade], tone: currentReview.grade };
  }, [currentReview, history, cursor]);

  /** 대국 칸(연습 중이면 연습 칸) 제목 줄의 힌트 한 줄. 한수쉼은 화살표로 그릴 수 없어 이 줄만 말한다. */
  const hintNote = hint.searching
    ? "힌트를 찾는 중…"
    : hint.move
      ? `AI의 수 ${describeMove(hint.move, position.board).short}`
      : hint.failed
        ? "힌트를 찾지 못했습니다."
        : null;

  const lastMove = useMemo(() => arrowOf(entry.move), [entry.move]);

  /** 장군을 맞은 궁의 자리. 판에서 붉게 테를 두른다. */
  const checkedKing = useMemo(() => {
    if (checkers.length === 0) return null;
    return (
      Object.entries(position.board).find(
        ([, p]) => p.toLowerCase() === "k" && sideOf(p) === position.turn
      )?.[0] ?? null
    );
  }, [checkers, position]);

  const tableRef = useBoardFit(onBoard);

  // --- 대국자 카드 ------------------------------------------------------

  // 판은 초를 아래에 놓고 그린다. 뒤집으면 위아래가 바뀐다.
  const bottomSide: Side = boardFlipped ? "han" : "cho";
  const topSide: Side = boardFlipped ? "cho" : "han";

  const scores = useMemo(() => scoreBoard(position), [position]);

  /**
   * 두던 판을 어떤 상차림으로 시작했는지. 대국 패널이 고른 칸을 짚는다. 시작 국면에서
   * 읽는다 - 몇 수 두면 마·상이 움직여 지금 판으로는 되읽을 수 없다.
   */
  const startSetups = useMemo(() => {
    const board = parseFen(playHistory[0].fen).board;
    return { cho: detectSetup(board, "cho"), han: detectSetup(board, "han") };
  }, [playHistory]);

  const playerOf = useCallback(
    (side: Side) => {
      const me = openGame ? openGame.mySide : mySide;
      // 시계는 대국 탭에서만 보여준다. 지난 판에 남은 시간이 떠 있으면 아직 두는 판처럼 읽힌다.
      const timed = mode === "play" && clockSettings.enabled;
      return {
        side,
        // 연습 판은 실제로 두는 급수다. 불러온 기보의 이름(파일에 적힌 것)과 다를 수 있다.
        name: me === side ? "나" : practice ? engineLevel.name : openGame ? openGame.levelName : level.name,
        kind: (me === side ? "human" : "engine") as "human" | "engine",
        score: side === "cho" ? scores.cho : scores.han,
        // 이 진영이 잡아낸 기물 = 상대가 잃은 기물
        captured: capturedPieces(position, side === "cho" ? "han" : "cho") as PieceType[],
        active: !showOver && position.turn === side,
        thinking: engineTurn && position.turn === side,
        clock: timed ? clocks[side] : null,
        settings: timed ? clockSettings : null,
        tag: sideTag(gstatus, shownOutcome, side),
        layout: (narrow ? "row" : "stacked") as "row" | "stacked",
      };
    },
    [
      openGame, practice, engineLevel.name, mySide, level.name, scores, position, showOver,
      engineTurn, mode, clockSettings, clocks, gstatus, shownOutcome, narrow,
    ]
  );

  // 판이 규칙에 맞지 않을 때(불러온 기보가 이상할 때)만 헤더가 "잘못된 판" 을 건다.
  const problems = gstatus.kind === "invalid" && onBoard ? gstatus.problems : null;

  // 눈으로는 대국자 카드와 헤더가 말하는 것을 화면 읽기 프로그램에 한 줄로 알린다.
  const spoken = !onBoard
    ? ""
    : shownOutcome
      ? outcomeMessage(shownOutcome)
      : (statusMessage(gstatus) ?? "");

  // --- 화면 -------------------------------------------------------------

  /*
   * 엔진이 뜨기 전에도 헤더와 메뉴는 선다. 로딩·실패 화면은 판 자리(대국·기보)에만 서고,
   * 엔진을 쓰지 않는 목록 화면은 엔진을 기다리지 않고, 엔진이 못 떠도 열린다.
   */
  const booting = status !== "ready" && !Page;

  const thinking = engineTurn && Boolean(snapshot?.running);

  /* 연 판의 머리 한 줄(목록으로·어떤 판인지·저장). 폰에서는 판 위로 올라간다. 목록으로 가면 연습도 끝난다. */
  const gameBar = openGame && (
    <GameBar
      game={openGame}
      busy={review.running}
      onClose={() => {
        stopPractice();
        archive.close();
      }}
      onSave={archive.save}
    />
  );

  // 로그인·로그아웃. 넓은 화면은 왼쪽 메뉴 맨 아래, 폰은 헤더와 ☰ 메뉴 칸(한 폭에 한 자리).
  const account = {
    loggedIn: server.loggedIn,
    loginPath: server.loginPath,
    busy: server.busy,
    onSignOut: server.signOut,
  };

  return (
    <div className={"app" + (Page || booting ? " on-page" : "")}>
      <SideNav
        menu={MENU}
        mode={mode}
        onMode={goMode}
        onUpdates={() => setUpdatesOpen(true)}
        onNotice={() => setNoticeOpen(true)}
        account={narrow ? undefined : account}
      />
      <AppHeader
        problems={problems}
        spoken={spoken}
        account={narrow ? account : undefined}
        menu={MENU}
        mode={mode}
        onMode={goMode}
        onUpdates={() => setUpdatesOpen(true)}
        onNotice={() => setNoticeOpen(true)}
      />
      {/* 처음부터 있어야 새 말을 읽어 준다. 내용이 없어도 요소는 남겨 둔다. */}
      <p className="sr-only" role="status">
        {notice}
      </p>

      {Page ? (
        <main className="page">
          <Page games={games} server={server} analysis={analysis} endgame={endgame} mistakes={mistakes} coach={coach} />
        </main>
      ) : booting ? (
        <main className="page">
          <BootScreen failed={status === "error"} progress={progress} error={error} />
        </main>
      ) : listView ? (
        <main className="layout list">
          <GameList
            rows={server.rows}
            now={Date.now()}
            onOpen={openArchived}
            onLoad={archive.load}
            page={archive.page}
            onPage={archive.setPage}
            error={archive.error}
            freshId={archive.freshId}
            server={server}
          />
        </main>
      ) : (
        <main className="layout">
          <section className="board-col">
            <div className="table" ref={tableRef}>
              {/*
                판 칸에는 판만 둔다. 판 크기가 남은 높이로 정해져서, 위아래에 무언가
                뜨고 지면 판이 줄었다 늘었다 한다. 폰은 오른쪽 칸이 판 아래로 내려가서
                대국자 카드를 판 위아래에 붙이고, 연 판의 머리 줄을 맨 위에 둔다(판은
                폰에서 폭으로 크기가 정해져 줄지 않는다).
              */}
              {narrow && gameBar}
              {narrow && <PlayerCard {...playerOf(topSide)} />}

              <div className="board-stage">
                <Board
                  board={position.board}
                  flipped={boardFlipped}
                  selected={selected}
                  targets={touch.targets}
                  lastMove={lastMove}
                  bestMove={bestArrow}
                  checkedKing={checkedKing}
                  onSquareClick={touch.onSquareClick}
                  onMove={touch.onMove}
                  onPick={touch.onSquareClick}
                  canPick={touch.canPick}
                  // 지금 보고 있는 국면이 방금 난 그 국면일 때만 난다. 두 탭 모두에서.
                  flyMove={fly && fly.ply === cursor ? fly : null}
                  callout={mode === "play" || practicing ? callouts.callout : null}
                  gradeBadge={gradeBadge}
                />
              </div>

              {narrow && <PlayerCard {...playerOf(bottomSide)} />}
            </div>
          </section>

          <section className={"side-col" + (mode === "play" ? " play" : "")}>
            {!narrow && gameBar}

            {/* 상대가 위, 내가 아래 - 판과 같은 순서로 포갠다. */}
            {!narrow && (
              <div className="players">
                <PlayerCard {...playerOf(topSide)} />
                <PlayerCard {...playerOf(bottomSide)} />
              </div>
            )}

            {/*
              연습 판은 대국 탭과 같은 조작 줄이다(무르기·다시, 한수쉼, 힌트, 수 슬라이더 없음).
              끝나도 '이전·다음' 으로 바꾸지 않는다 - 연습이라 무르고 다른 수를 둬 보는 것이 쓸모다.
            */}
            <BoardControls
              mode={mode === "games" && !practice ? "games" : "play"}
              cursor={cursor}
              first={first}
              last={history.length - 1}
              canPass={canTouchBoard && touch.passSquare !== null}
              canHint={canHint}
              finished={mode === "play" && ended}
              onJump={goTo}
              onUndo={undoMove}
              onFlip={flip}
              onPass={touch.pass}
              onHint={hint.ask}
            />

            {mode === "play" && (
              <PlayPanel
                mySide={mySide}
                levelId={levelId}
                started={started}
                moved={moved}
                ended={ended}
                clockId={clockId}
                onClock={setClockId}
                variant={prefs.variant}
                onVariant={(v) => setPrefs((o) => ({ ...o, variant: v }))}
                thinking={thinking}
                hintNote={hintNote}
                onMySide={(s) => {
                  // 쪽은 내가 첫 수를 두기 전에만 바뀐다(moved). 그때 판에 수가 있으면 한을
                  // 잡아 엔진이 먼저 둔 수뿐이다. 그대로 두면 엔진이 둔 초의 첫 수가 내 수가
                  // 되어 바꾸자마자 잠기므로, 처음 국면(상차림은 그대로)으로 다시 놓는다.
                  if (s !== mySide && started) startFrom(parseFen(playHistory[0].fen));
                  setMySide(s);
                  // 고른 쪽을 아래에 놓는다. 앉은 자리에서 보는 것이 기본이고,
                  // 뒤집어 보고 싶으면 판 뒤집기로 언제든 바꾼다.
                  setFlipped(s === "han");
                  playedFor.current = null;
                }}
                onLevel={setLevelId}
                setups={startSetups}
                onSetup={(side: Side, setup: Setup) =>
                  startFrom({ ...position, board: applySetup(position.board, side, setup) })
                }
                onNewGame={() => setAsking({ kind: "new", changed: false, ...newGameAsk() })}
                onResign={() => setAsking({ kind: "resign" })}
              />
            )}

            {/*
              형세가 위, 복기가 아래 - 지금 국면의 형세를 보고 그 수의 설명으로 들어간다.
              형세는 복기 전에는 그릴 것이 없어 뜨지 않는다. 수를 옮기는 것은 판 조작 줄이
              (이전·다음과 수 슬라이더로) 맡는다. 연습 판을 두는 동안에는 둘 자리에 연습 칸이 선다.
            */}
            {openGame && !practice && (
              <>
                <EvalGraph history={history} cursor={cursor} />
                <ReviewPanel
                  moveCount={openGame.history.length - 1}
                  depthId={reviewDepthId}
                  threads={engine?.singleThread ? 1 : prefs.threads}
                  onDepth={setReviewDepthId}
                  running={review.running}
                  progress={review.progress}
                  reviewed={reviewed}
                  mySide={openGame.mySide}
                  cursor={cursor}
                  error={review.error}
                  onStart={() => void startReview()}
                  onStop={review.stop}
                  canPractice={canPracticeFrom(currentReview, openGame.mySide)}
                  onPractice={startPractice}
                />
              </>
            )}
            {practice && (
              <PracticePanel
                retry={practice.retry}
                levelName={engineLevel.name}
                thinking={thinking}
                hintNote={hintNote}
                outcome={practiceOutcome}
                onRestart={restartPractice}
                onBack={stopPractice}
              />
            )}
          </section>
        </main>
      )}

      {/*
        제보 버튼. 어느 탭에서나 같은 자리에 있다 - 사고는 어디서든 나고, 그때
        찾아 헤매게 하면 제보가 오지 않는다. 지금 보고 있는 판을 같이 담아 준다.
        엔진이 못 뜬 화면은 진단 줄을 담은 제 버튼(BootScreen)을 쓴다.
      */}
      {!booting && (
        <FeedbackButton
          detail={`${screen?.label ?? mode} · ${history.length - 1}수 · ${entry.fen}`}
        />
      )}

      {/* 결과 창은 대국 탭에서 판이 끝나는 순간에만 뜬다. 기보 탭에서 끝난 판을 열 때는 뜨지 않는다. */}
      {mode === "play" && resultOpen && outcome && (
        <GameOverDialog
          outcome={outcome}
          mySide={mySide}
          onReview={() => {
            setResultOpen(false);
            openArchived(gameId);
          }}
          onClose={() => setResultOpen(false)}
        />
      )}

      {updatesOpen && (
        <UpdatesDialog
          onClose={() => setUpdatesOpen(false)}
          onNotice={() => {
            setUpdatesOpen(false);
            setNoticeOpen(true);
          }}
        />
      )}
      {noticeOpen && <NoticeDialog onClose={() => setNoticeOpen(false)} />}

      {/*
        새 대국은 언제 눌러도 묻는다. 무엇이 달라지는지 한 줄만 상황마다 다르게 적는다(asking 주석).
        다시 물을 때는 창을 새로 띄워 초점을 '취소' 로 돌린다. 다시 묻는 것은 기권패로 남는지가
        바뀐 때뿐이라 resign 이 열쇠가 된다.
      */}
      {asking?.kind === "new" && (
        <ConfirmDialog
          key={String(asking.resign)}
          title="새 대국을 시작할까요?"
          message={(asking.changed ? "그사이 판이 바뀌었습니다. " : "") + asking.message}
          confirmLabel="새 대국"
          // 기권패로 남는 것만 되돌릴 수 없다. 기권 확인과 같은 붉은 단추다.
          danger={asking.resign}
          onConfirm={() => {
            const now = newGameAsk();
            if (now.resign !== asking.resign) {
              setAsking({ kind: "new", changed: true, ...now });
              return;
            }
            setAsking(null);
            newGame(now.resign);
          }}
          onCancel={() => setAsking(null)}
        />
      )}
      {asking?.kind === "resign" && (
        <ConfirmDialog
          title="기권할까요?"
          message="이 판은 기권패로 끝납니다."
          confirmLabel="기권"
          danger
          onConfirm={() => {
            setAsking(null);
            resign();
          }}
          onCancel={() => setAsking(null)}
        />
      )}
    </div>
  );
}
