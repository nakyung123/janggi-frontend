// 코치 대국 - AI 와 한 판을 두며 내 수마다 등급과 최선수를 그 자리에서 알린다. 큰 실수면 AI 가 두기 전에 멈춘다
//
// 설계와 까닭은 docs/plan-coach.md(로컬 전용)에 있다. 여기에는 코드를 읽을 때 필요한 것만 적는다.
//
// **엔진은 App 이 넘긴다**(끝내기 hooks/useEndgame 과 같은 길). App 은 이 화면일 때만 엔진을 넘기고, 엔진
// 설정(규칙, 실력)도 App 이 계산해 건다. 실력은 AI 가 둘 차례(aiSearching)에만 상대 급수이고 그 밖에는 20 이다 -
// 내 수를 재는 탐색이 상대 급수의 세기로 돌면 등급이 틀린다. 여기서는 setOptions 도 stop 도 부르지 않는다
// (useEndgame 머리 주석의 까닭).
//
// 한 수의 흐름
//   1. 내 차례가 되어 합법수를 받으면 그 국면을 미리 잰다(analyzeOnce, COACH_LIMITS). 사람이 생각하는 동안이다.
//      잰 것은 국면 열쇠마다 두어, [다시 두기]로 같은 국면에 돌아오면 다시 쓴다. 힌트도 이것의 최선수를 보인다.
//   2. 내가 두면 1 을 기다린 뒤 둔 뒤 국면을 같은 탐색량으로 잰다. 엔진에 줄을 세우는 것은 늘 앞의 것이
//      끝난 뒤다 - analyzeOnce 는 줄을 선 앞 탐색을 버리므로(engine.ts 의 searchGen).
//   3. 등급은 복기와 같은 reviewAt(janggi/review.ts)이 매기고, 멈출지는 stopOf(janggi/coach.ts)가 정한다.
//
// **재는 동안 useAnalysis 에는 두기 전 국면을 넘긴다.** useAnalysis 는 국면 열쇠나 설정 열쇠가 바뀌면
// engine.stop() 을 부르고, stop 은 돌고 있는 analyzeOnce 를 끊는다(멀티스레드는 얕은 답, 단일 스레드는 최선수
// 없는 답). 내 수를 두자마자 열쇠가 바뀌면 아직 덜 끝난 미리 재기가 끊긴다. 그래서 재기·멈춤·실패 동안에는
// 열쇠를 두기 전 국면에 묶고, 설정 열쇠에는 AI 차례인지만 넣는다. 둔 뒤 국면의 합법수·장군은 재기가 직접 묻는다.
//
// **늦은 답을 버린다.** 재기에는 "몇 번째 판 · 몇 번째 수 · 몇 번째 재기" 꼬리표를 단다. 판을 닫거나(화면을
// 떠남) 새 판·다시 두기·무르기 뒤에 온 답은 버린다(useMistakes 의 tryKey 와 같다).
//
// **남기지 않는다.** 기보 목록·전적·측정 이벤트·이 기기의 저장 어디에도 넣지 않는다. 화면을 떠나면 판이 닫힌다.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { playMoveSound } from "../audio/sound";
import type { JanggiEngine } from "../engine/engine";
import { COACH_LIMITS, ENGINE_MOVE_CAP_MS, MIN_THINK_MS, levelById, limitsOf } from "../engine/levels";
import type { PositionRef, Variant } from "../engine/types";
import { forgetIfMoved, positionKey } from "../engine/types";
import { useAnalysis } from "../engine/useEngine";
import type { EngineStatus } from "../engine/useEngine";
import type { Position, Square } from "../janggi/board";
import { START_FEN, parseFen, undoTarget } from "../janggi/board";
import type { CoachMark, CoachTally } from "../janggi/coach";
import { INACCURACY_SHOW_MS, stopOf, tallyOf } from "../janggi/coach";
import type { HistoryEntry } from "../janggi/history";
import { movesOf, nextEntry, startHistory } from "../janggi/history";
import { arrowOf, describeMove, splitMove } from "../janggi/notation";
import type { PieceChar, Side } from "../janggi/pieces";
import { sideOf } from "../janggi/pieces";
import { repeatCandidate, withoutRepeat } from "../janggi/repetition";
import type { ReviewLook, ReviewedMove } from "../janggi/review";
import { readLook, reviewAt } from "../janggi/review";
import { gameStatus, isGameOver, outcomeMessage, outcomeOf, trailingPasses, variantRules } from "../janggi/status";
import type { GameStatus } from "../janggi/status";
import { noteTrouble } from "../report/errors";
import { useBoardTouch } from "./useBoardTouch";
import type { EndgameBoardView, EndgameControls } from "./useEndgame";

export type CoachPhase = "setup" | "mine" | "measuring" | "paused" | "failed" | "ai" | "over";

interface Options {
  /** 코치 대국 화면일 때만 엔진. 다른 화면이면 null 이라 아무것도 묻지 않는다. */
  engine: JanggiEngine | null;
  engineStatus: EngineStatus;
  /** 이 화면에 있는지. 떠나면 판을 닫는다. */
  active: boolean;
  /** 대국 화면의 기본 규칙. 판을 두는 동안 바뀌면 그 판도 그 규칙으로 판정한다(대국 탭과 같다). */
  variant: Variant;
}

export interface CoachBoard {
  engineStatus: EngineStatus;
  variant: Variant;
  phase: CoachPhase;
  /** App 이 엔진 실력을 상대 급수로 낮춰도 되는 때. phase === "ai" 일 때만 참. */
  aiSearching: boolean;
  levelId: string;
  mySide: Side;
  start: (side: Side, levelId: string) => void;
  /** 같은 쪽·급수로 새 판 */
  restart: () => void;
  /** 시작 화면으로 */
  close: () => void;
  position: Position;
  status: GameStatus;
  /** bestMove: 아쉬운 수·[최선수 보기]·힌트의 화살표 */
  view: EndgameBoardView;
  /**
   * 판 조작 줄. first 는 되짚을 수 있는 가장 앞 칸이다. 재는 중·멈춤에는 지금 칸으로 두어 [처음으로]·[무르기]를
   * 잠근다 - 그동안 무르기는 아무 일도 하지 않는다(멈춤에는 제 단추 셋이 있다).
   */
  controls: EndgameControls & { first: number };
  /** 마지막으로 매긴 내 수. 다음 내 수를 두면 바뀐다. */
  review: ReviewedMove | null;
  /** paused 에서: 내 수를 물리고 mine */
  retry: () => void;
  /** paused 에서: retry 하고 그 국면에 최선수 화살표와 bestDoes 를 띄움 */
  revealBest: () => void;
  /** paused 에서: 그대로 두고 ai */
  keep: () => void;
  /** failed 에서: 둔 뒤 재기를 다시 */
  remeasure: () => void;
  tally: CoachTally;
  /**
   * 이번 판에서 힌트를 본 국면 수. 같은 국면은 여러 번 봐도 한 번이다. 무르기로 되감은 수의 힌트도 센다 - 본 것은
   * 무른다고 사라지지 않는다(물린 큰 실수를 고친 큰 실수로 남기는 것과 같은 까닭).
   */
  hints: number;
  result: { winner: Side | null; reason: string } | null;
  hintNote: string | null;
  bannedNote: string | null;
}

interface Game {
  /** 몇 번째 판. 늦은 답의 꼬리표에 들어간다. */
  seq: number;
  side: Side;
  levelId: string;
  history: HistoryEntry[];
  cursor: number;
  /** 끝난 판의 결과. 끝난 그 국면에서 굳힌다 - 끝난 뒤 이전으로 되짚어도 바뀌지 않는다. */
  result: { winner: Side | null; reason: string } | null;
}

/** 내 수를 두고 AI 가 두기 전까지의 단계. 없으면(null) 내 차례이거나 AI 차례다. */
type Stage =
  | { kind: "measuring"; tag: string }
  | { kind: "paused"; tag: string; checkers: string[] }
  | { kind: "failed"; tag: string };

/** 미리 잰 국면 하나. 힌트가 읽는다. */
type Pre = { key: string; look: ReviewLook } | { key: string; failed: true };

const EMPTY_HISTORY: HistoryEntry[] = startHistory(START_FEN);

/** 늦은 답을 버릴 때 던지는 것. 사용자가 겪은 실패가 아니라 적지 않는다. */
class Stale extends Error {}

export function useCoach(options: Options): CoachBoard {
  const { engine, engineStatus, active, variant } = options;

  const [game, setGame] = useState<Game | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [review, setReview] = useState<ReviewedMove | null>(null);
  const [marks, setMarks] = useState<CoachMark[]>([]);
  const [selected, setSelected] = useState<Square | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [fly, setFly] = useState<{ from: Square; to: Square; captured?: PieceChar; ply: number; key: number } | null>(null);
  const [pre, setPre] = useState<Pre | null>(null);
  /** 힌트를 누른 국면의 열쇠 */
  const [hintAt, setHintAt] = useState<string | null>(null);
  /** 이번 판에서 힌트를 본 국면들의 열쇠 */
  const [hinted, setHinted] = useState<readonly string[]>([]);
  /** [최선수 보기]로 띄운 화살표. 그 국면에 있는 동안만 선다. */
  const [revealed, setRevealed] = useState<{ key: string; best: string } | null>(null);
  const [bannedAt, setBannedAt] = useState<string | null>(null);

  const seqRef = useRef(0);
  /** 재기를 다시 건 횟수. 꼬리표에 들어간다. */
  const measureN = useRef(0);
  /** 지금 살아 있는 재기의 꼬리표. 재기가 끝나 답을 남기기 전에 이것과 견준다. */
  const tagRef = useRef<string | null>(null);
  tagRef.current = game && stage ? stage.tag : null;
  const seqNow = useRef<number | null>(null);
  seqNow.current = game?.seq ?? null;
  /** 이 판에서 미리 잰 국면들. 열쇠는 positionKey. 판마다 새로 만든다. */
  const looks = useRef(new Map<string, Promise<ReviewLook>>());

  const mySide: Side = game?.side ?? "cho";
  const aiSide: Side = mySide === "cho" ? "han" : "cho";
  const levelId = game?.levelId ?? "";
  const history = game?.history ?? EMPTY_HISTORY;
  const cursor = game?.cursor ?? 0;
  const tip = history.length - 1;
  const atTip = cursor === tip;
  const entry = history[cursor];
  const position = useMemo(() => parseFen(entry.fen), [entry.fen]);

  const ref: PositionRef = useMemo(
    () => ({ startFen: history[0].fen, moves: movesOf(history.slice(0, cursor + 1)) }),
    [history, cursor]
  );
  /** useAnalysis 에 넘길 국면. 재기·멈춤·실패 동안에는 내 수를 두기 전 국면이다(머리 주석). */
  const beforeRef: PositionRef = useMemo(
    () => ({ startFen: history[0].fen, moves: movesOf(history.slice(0, Math.max(0, cursor))) }),
    [history, cursor]
  );
  const askRef = stage ? beforeRef : ref;

  const asking = game ? engine : null;
  const result = game?.result ?? null;

  const repeat = useMemo(
    () => (game && variant === "janggimodern" ? repeatCandidate(askRef.startFen, askRef.moves) : null),
    [game, variant, askRef]
  );

  const level = levelById(levelId || "k18");
  const aiTurnRaw = game !== null && stage === null && result === null && atTip && position.turn === aiSide;

  const { snapshot, legal, checkers, banned, probed } = useAnalysis(
    asking,
    askRef,
    aiTurnRaw,
    { ...limitsOf(level), movetimeMs: ENGINE_MOVE_CAP_MS },
    // 실력과 AI 차례인지만 넣는다. App 이 실력을 바꾼 뒤(setOptions 가 탐색을 끊는다) 다시 묻게 한다.
    // 단계(재기·멈춤)는 넣지 않는다 - 넣으면 내 수를 두는 순간 미리 재기가 끊긴다(머리 주석).
    `coach|${variant}|${aiTurnRaw}|${level.skill}`,
    repeat
  );
  const playable = useMemo(() => withoutRepeat(legal, banned), [legal, banned]);

  const status: GameStatus = useMemo(
    () =>
      stage
        ? { kind: "playing" }
        : gameStatus({
            position,
            legal,
            checkers,
            ready: probed,
            plies: cursor,
            ...variantRules(variant),
            passesInRow: trailingPasses(ref.moves),
          }),
    [stage, position, legal, checkers, probed, cursor, variant, ref]
  );
  const overNow = game !== null && !stage && atTip && isGameOver(status);
  const aiTurn = aiTurnRaw && !overNow;

  const phase: CoachPhase = !game
    ? "setup"
    : stage
      ? stage.kind
      : result || overNow
        ? "over"
        : position.turn === aiSide && atTip
          ? "ai"
          : "mine";

  // 화면을 떠나면 판을 닫는다. 돌아오면 시작 화면부터.
  useEffect(() => {
    if (!active) {
      setGame(null);
      setStage(null);
      setSelected(null);
    }
  }, [active]);

  // 판 끝에서 끝나면 결과를 굳힌다.
  useEffect(() => {
    if (!game || game.result || !overNow) return;
    const o = outcomeOf(status, null, null);
    if (!o) return;
    const done = { winner: o.winner, reason: outcomeMessage(o) };
    setGame((g) => (g && g.seq === game.seq && !g.result ? { ...g, result: done } : g));
    setSelected(null);
  }, [game, overNow, status]);

  // --- 재기 ---------------------------------------------------------------------

  /** 이 국면을 잰 것. 이미 쟀거나 재는 중이면 그것을 돌려준다. 실패하면 지워 다음에 다시 잰다. */
  const lookAt = useCallback(
    (e: JanggiEngine, r: PositionRef): Promise<ReviewLook> => {
      const key = positionKey(r);
      const had = looks.current.get(key);
      if (had) return had;
      const map = looks.current;
      const look = e.analyzeOnce(r, COACH_LIMITS).then((snap) => readLook(snap, 0, false));
      map.set(key, look);
      look.catch(() => map.delete(key));
      return look;
    },
    []
  );

  // 1. 내 차례에 합법수를 받으면 미리 잰다.
  const myTurn = phase === "mine" && atTip;
  const askKey = positionKey(askRef);
  useEffect(() => {
    if (!engine || !game || !myTurn || !probed) return;
    const key = positionKey(ref);
    const seq = game.seq;
    lookAt(engine, ref).then(
      (look) => {
        if (seqNow.current === seq) setPre((p) => (p?.key === key && "look" in p ? p : { key, look }));
      },
      (err: unknown) => {
        if (seqNow.current !== seq) return;
        noteTrouble("코치 대국", err);
        setPre({ key, failed: true });
      }
    );
    // ref 는 askKey 에 들어 있다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, game?.seq, myTurn, probed, askKey, lookAt]);

  /** 2·3. 둔 뒤 국면을 재고 등급을 매긴다. 꼬리표가 지금과 같을 때만 답을 남긴다. */
  const measure = useCallback(
    (g: Game, hist: HistoryEntry[], tag: string) => {
      const live = () => tagRef.current === tag;
      const ply = hist.length - 1;
      const startFen = hist[0].fen;
      const moves = movesOf(hist);
      const before: PositionRef = { startFen, moves: moves.slice(0, -1) };
      const after: PositionRef = { startFen, moves };
      const run = async () => {
        if (!engine) throw new Error("AI 가 아직 준비되지 않았습니다.");
        const b = await lookAt(engine, before);
        if (!live()) throw new Stale();
        const probe = await engine.probe(after);
        if (!live()) throw new Stale();
        const snap = await engine.analyzeOnce(after, COACH_LIMITS);
        if (!live()) throw new Stale();
        const a = readLook(snap, b.score, false);
        const reviewed = await reviewAt(engine, { startFen, moves, m: ply - 1, before: b, after: a });
        const afterStatus = gameStatus({
          position: parseFen(hist[ply].fen),
          legal: new Set(probe.legal),
          checkers: probe.checkers,
          ready: true,
          plies: ply,
          ...variantRules(variant),
          passesInRow: trailingPasses(moves),
        });
        return { reviewed, afterStatus, checkers: probe.checkers };
      };
      run().then(
        ({ reviewed, afterStatus, checkers: afterCheckers }) => {
          if (!live()) return;
          setReview(reviewed);
          setMarks((ms) => [...ms, { ply, grade: reviewed.grade, kept: true }]);
          const o = outcomeOf(afterStatus, null, null);
          if (o) {
            // 내 수로 판이 끝났다(외통 등). 멈추지 않고 끝난 판으로 간다.
            setGame((cur) =>
              cur && cur.seq === g.seq ? { ...cur, result: { winner: o.winner, reason: outcomeMessage(o) } } : cur
            );
            setStage(null);
          } else if (stopOf(reviewed.grade) === "pause") {
            setStage({ kind: "paused", tag, checkers: afterCheckers });
          } else {
            setStage(null);
          }
        },
        (err: unknown) => {
          if (err instanceof Stale || !live()) return;
          noteTrouble("코치 대국", err);
          setStage({ kind: "failed", tag });
        }
      );
    },
    [engine, lookAt, variant]
  );

  // --- 수 두기 ------------------------------------------------------------------

  /** 판에 한 수를 놓는다. 내 수면 재기를 건다. */
  const place = useCallback(
    (from: Square, to: Square, animate: boolean, mine: boolean) => {
      if (!game) return;
      const base = game.history.slice(0, game.cursor + 1);
      const board = parseFen(base[base.length - 1].fen).board;
      playMoveSound(from !== to && board[to] ? "capture" : "move");
      setFly(animate && from !== to ? { from, to, captured: board[to], ply: base.length, key: Date.now() } : null);
      setSelected(null);
      const hist = [...base, nextEntry(base[base.length - 1].fen, from, to)];
      const next: Game = { ...game, history: hist, cursor: hist.length - 1 };
      setGame(next);
      if (mine) {
        measureN.current += 1;
        const tag = `${game.seq}|${hist.length - 1}|${measureN.current}`;
        tagRef.current = tag;
        setStage({ kind: "measuring", tag });
        setReview(null);
        setRevealed(null);
        measure(next, hist, tag);
      }
    },
    [game, measure]
  );

  const pushMine = useCallback(
    (from: Square, to: Square, animate = true) => {
      if (phase !== "mine" || !atTip) return;
      place(from, to, animate, true);
    },
    [phase, atTip, place]
  );

  // AI 가 둔다. 대국 탭·끝내기와 같다: 탐색이 끝난 수를 뜸을 들여 두고, 같은 국면에서 두 번 두지 않는다.
  // 바로 앞 내 수가 아쉬운 수면 뜸을 늘린다 - 그 판에 선 AI의 수 화살표를 볼 시간(INACCURACY_SHOW_MS).
  const playedFor = useRef<string | null>(null);
  const afterInaccuracy = review !== null && review.index === cursor && review.grade === "inaccuracy";
  useEffect(() => {
    const key = positionKey(ref);
    playedFor.current = forgetIfMoved(playedFor.current, key);
    if (!aiTurn) return;
    if (!snapshot || snapshot.running || !snapshot.bestmove) return;
    if (playedFor.current === key) return;
    const answer =
      snapshot.bestmove === banned
        ? [...playable].sort((a, b) => Number(arrowOf(a) === null) - Number(arrowOf(b) === null))[0]
        : snapshot.bestmove;
    const { from, to } = splitMove(answer ?? "");
    if (!from || !to) return;
    const timer = window.setTimeout(() => {
      playedFor.current = key;
      place(from, to, true, false);
    }, afterInaccuracy ? Math.max(MIN_THINK_MS, INACCURACY_SHOW_MS) : MIN_THINK_MS);
    return () => window.clearTimeout(timer);
  }, [aiTurn, snapshot, ref, place, banned, playable, afterInaccuracy]);

  // --- 판 만지기 -----------------------------------------------------------------

  const bannedNote =
    bannedAt === positionKey(ref) ? "같은 수를 세 번 되풀이할 수 없습니다. 다른 수를 두세요." : null;

  const touch = useBoardTouch({
    legal: playable,
    banned,
    onBanned: () => setBannedAt(positionKey(ref)),
    position,
    selected,
    setSelected,
    canTouch: myTurn && probed,
    pushMove: pushMine,
  });

  /** 내 수를 물린다. 매긴 표시는 물린 것(kept=false)으로 남긴다 - 판 요약이 고친 큰 실수로 센다. */
  const takeBack = (): string | null => {
    if (!game || stage?.kind !== "paused") return null;
    const hist = game.history.slice(0, -1);
    const ply = game.history.length - 1;
    setGame({ ...game, history: hist, cursor: hist.length - 1 });
    setMarks((ms) => ms.map((m) => (m.ply === ply && m.kept ? { ...m, kept: false } : m)));
    setStage(null);
    setSelected(null);
    setFly(null);
    return positionKey({ startFen: hist[0].fen, moves: movesOf(hist) });
  };

  /** 힌트 - 새 탐색을 걸지 않고 미리 잰 것의 최선수를 보인다. */
  const currentKey = positionKey(ref);
  const hintAsked = hintAt === currentKey;
  const preHere = pre && pre.key === currentKey ? pre : null;
  const canHint = myTurn && probed && !hintAsked;
  const hintMove = hintAsked && preHere && "look" in preHere ? preHere.look.best : null;
  const hintNote = hintAsked
    ? hintMove
      ? `AI의 수 ${describeMove(hintMove, position.board).short}`
      : preHere && "failed" in preHere
        ? "힌트를 찾지 못했습니다."
        : "힌트를 찾는 중…"
    : null;

  /** 무르기 - 내 차례가 나올 때까지 되감는다(대국·끝내기와 같다). 되감은 수의 표시는 지운다. */
  const undo = () => {
    if (!game || result || phase === "measuring" || phase === "paused") return;
    const target = undoTarget(
      game.history.map((h) => h.fen),
      game.cursor,
      game.side
    );
    if (target === game.cursor) return;
    setSelected(null);
    setFly(null);
    setStage(null);
    setGame({ ...game, history: game.history.slice(0, target + 1), cursor: target });
    setMarks((ms) => ms.filter((m) => !m.kept || m.ply <= target));
    setReview((r) => (r && r.index > target ? null : r));
  };

  /** 끝난 판을 되짚는다. 두는 동안에는 늘 판 끝이다. */
  const goTo = (i: number) => {
    if (!game || !result) return;
    const next = Math.max(0, Math.min(game.history.length - 1, i));
    if (next === game.cursor) return;
    setFly(null);
    setGame({ ...game, cursor: next });
  };

  // --- 판에 넘길 것 ----------------------------------------------------------------

  const shownCheckers = stage?.kind === "paused" ? stage.checkers : stage ? [] : checkers;
  const checkedKing =
    shownCheckers.length > 0
      ? (Object.entries(position.board).find(([, p]) => p.toLowerCase() === "k" && sideOf(p) === position.turn)?.[0] ?? null)
      : null;

  /*
   * 화살표. [최선수 보기]로 돌아온 국면, 힌트, 그리고 내 수가 아쉬운 수·큰 실수일 때 둔 직후의 판(AI 가 두기
   * 전까지). AI 가 두고 나면 지운다 - 다음 내 차례에 남아 있으면 힌트로 읽힌다.
   */
  const reviewArrow =
    review && cursor === review.index && (review.grade === "inaccuracy" || review.grade === "blunder")
      ? arrowOf(review.best)
      : null;
  const bestMove =
    revealed && revealed.key === currentKey ? arrowOf(revealed.best) : hintMove ? arrowOf(hintMove) : reviewArrow;

  const view: EndgameBoardView = {
    board: position.board,
    flipped,
    selected,
    targets: touch.targets,
    lastMove: arrowOf(entry.move),
    bestMove,
    checkedKing,
    onSquareClick: touch.onSquareClick,
    onMove: touch.onMove,
    onPick: touch.onSquareClick,
    canPick: touch.canPick,
    flyMove: fly && fly.ply === cursor ? fly : null,
  };

  const controls: CoachBoard["controls"] = {
    cursor,
    first: phase === "measuring" || phase === "paused" ? cursor : 0,
    last: tip,
    finished: result !== null,
    canPass: myTurn && touch.passSquare !== null,
    canHint,
    onJump: goTo,
    onUndo: undo,
    onFlip: () => setFlipped((f) => !f),
    onPass: touch.pass,
    onHint: () => {
      if (!canHint) return;
      setHintAt(currentKey);
      setHinted((h) => (h.includes(currentKey) ? h : [...h, currentKey]));
    },
  };

  const begin = (side: Side, id: string) => {
    seqRef.current += 1;
    looks.current = new Map();
    setGame({ seq: seqRef.current, side, levelId: id, history: startHistory(START_FEN), cursor: 0, result: null });
    setStage(null);
    setReview(null);
    setMarks([]);
    setSelected(null);
    setFly(null);
    setPre(null);
    setHintAt(null);
    setHinted([]);
    setRevealed(null);
    setBannedAt(null);
    // 내 쪽을 아래에 둔다. 한을 잡으면 뒤집어 놓는다.
    setFlipped(side === "han");
    playedFor.current = null;
  };

  return {
    engineStatus,
    variant,
    phase,
    aiSearching: phase === "ai",
    levelId,
    mySide,
    start: begin,
    restart: () => game && begin(game.side, game.levelId),
    close: () => {
      setGame(null);
      setStage(null);
      setSelected(null);
      setFly(null);
    },
    position,
    status: stage ? { kind: "playing" } : status,
    view,
    controls,
    review,
    retry: () => {
      takeBack();
    },
    revealBest: () => {
      const best = review?.best;
      const key = takeBack();
      if (key && best) setRevealed({ key, best });
    },
    keep: () => {
      if (stage?.kind === "paused") setStage(null);
    },
    remeasure: () => {
      if (!game || stage?.kind !== "failed") return;
      measureN.current += 1;
      const tag = `${game.seq}|${game.history.length - 1}|${measureN.current}`;
      tagRef.current = tag;
      setStage({ kind: "measuring", tag });
      measure(game, game.history, tag);
    },
    tally: useMemo(() => tallyOf(marks), [marks]),
    hints: hinted.length,
    result,
    hintNote,
    bannedNote,
  };
}
