// 코치 대국 - AI 와 한 판을 두며 내 수마다 등급과 최선수를 그 자리에서 본다
//
//   시작: 제목 · 한 줄 설명 → 카드 안에 상대 급수 고르기 · [초로 두기] [한으로 두기]
//   두기: [‹ 처음 화면으로] · 제목 · 누구와 두는지 → 판 → 판 조작 줄 → 상태 한 줄 → CoachPanel
//
// 짜임은 끝내기(components/endgame/)와 같다 - 시작은 글 화면(learn.css 의 learn-doc), 두기는 판 화면(판 |
// 오른쪽 칸, 폰은 쌓기). 판 아래 칸의 간격·상태 줄·단추 줄은 끝내기 것(endgame.css)을 그대로 쓴다.
// 큰 실수에서 멈춘 칸은 판 옆(폰은 판 아래)에 서고 판을 가리지 않는다.
//
// 고르는 즉시 시작한다("다음" 단추가 없다). 규칙은 대국 화면의 규칙을 그대로 쓴다. 시계는 없다.
// 이 화면은 엔진을 모른다. 상태는 App 이 쥔 훅(hooks/useCoach)이 준다. 쓰는 엔진 쪽 것은 급수 표뿐이다.

import { ChevronLeft } from "lucide-react";
import { useId, useState } from "react";
import { DEFAULT_LEVEL_ID, LEVELS, levelById, levelWaitLabel } from "../../engine/levels";
import type { CoachBoard } from "../../hooks/useCoach";
import type { Side } from "../../janggi/pieces";
import { SIDE_LABEL } from "../../janggi/pieces";
import type { PageProps } from "../../screens";
import { Board } from "../board/Board";
import { BoardControls } from "../board/BoardControls";
import { Dropdown } from "../common/Dropdown";
import { VARIANT_OPTIONS } from "../play/PlayPanel";
import { CoachPanel } from "./CoachPanel";

/** 쪽을 맨 위로 올린다(끝내기와 같은 까닭). 폰은 쪽 전체가 구른다. */
const toTop = () => document.scrollingElement?.scrollTo?.(0, 0);

/** 상태 한 줄. 재는 중·AI 차례가 먼저, 그다음 막힌 수·힌트 안내(끝내기와 같은 차례). */
function stateText(c: CoachBoard): string {
  if (c.phase === "measuring") return "수를 보는 중…";
  if (c.phase === "ai") return "AI가 생각 중…";
  if (c.phase === "paused") return "AI가 기다립니다.";
  if (c.phase === "failed") return "";
  if (c.bannedNote) return c.bannedNote;
  if (c.hintNote) return c.hintNote;
  return c.status.kind === "check" ? "내 차례 · 장군" : "내 차례";
}

function Start({ coach: c }: { coach: CoachBoard }) {
  const [levelId, setLevelId] = useState(DEFAULT_LEVEL_ID);
  const levelLabel = useId();
  const ready = c.engineStatus === "ready";
  const begin = (side: Side) => {
    c.start(side, levelId);
    toTop();
  };

  return (
    <div className="learn-doc">
      <h2 className="learn-title">코치 대국</h2>
      <p className="muted">
        AI와 한 판을 둡니다. 내 수마다 등급과 AI의 수를 바로 보여 줍니다. 큰 실수를 두면 AI가 두기 전에 멈추고 다시 둘
        기회를 줍니다. 기보와 전적에는 남지 않습니다.
      </p>

      <section className="panel coach-start" aria-label="코치 대국 시작">
        <div className="row">
          <span className="label" id={levelLabel}>
            상대 급수
          </span>
          <Dropdown
            value={levelId}
            labelledBy={levelLabel}
            onChange={setLevelId}
            options={LEVELS.map((l) => {
              const wait = levelWaitLabel(l);
              return { value: l.id, label: l.name, hint: wait ? `한 수 ${wait}` : undefined };
            })}
          />
        </div>
        <div className="endgame-actions">
          <button type="button" className="primary" disabled={!ready} onClick={() => begin("cho")}>
            초로 두기
          </button>
          <button type="button" disabled={!ready} onClick={() => begin("han")}>
            한으로 두기
          </button>
        </div>
        {!ready && (
          <p className="muted" role="status">
            {c.engineStatus === "error" ? "AI를 띄우지 못해 둘 수 없습니다." : "AI를 불러오는 중입니다."}
          </p>
        )}
      </section>
    </div>
  );
}

function Play({ coach: c }: { coach: CoachBoard }) {
  const ready = c.engineStatus === "ready";
  const level = levelById(c.levelId);

  return (
    <div className="learn-fit endgame">
      <div className="learn-main">
        <div className="learn-head">
          <div className="game-back">
            <button type="button" className="back" onClick={c.close}>
              <ChevronLeft size={20} strokeWidth={2} aria-hidden />
              처음 화면으로
            </button>
          </div>
          <h2 className="learn-title">코치 대국</h2>
          <p className="muted">
            {SIDE_LABEL[c.mySide]} · {level.name} AI와 둡니다 · 규칙: {VARIANT_OPTIONS.find((v) => v.id === c.variant)?.label}
          </p>
        </div>

        <div className="learn-stage">
          {ready ? (
            <Board {...c.view} />
          ) : (
            <p className="muted endgame-wait" role="status">
              {c.engineStatus === "error" ? "AI를 띄우지 못해 둘 수 없습니다." : "AI를 불러오는 중입니다."}
            </p>
          )}
        </div>

        <div className="learn-desc endgame-desc">
          <BoardControls mode="play" {...c.controls} />
          {c.phase !== "over" && (
            <p className="endgame-state" role="status">
              {stateText(c)}
            </p>
          )}
          <CoachPanel
            coach={c}
            onNew={() => {
              c.restart();
              toTop();
            }}
            onClose={() => {
              c.close();
              toTop();
            }}
          />
        </div>
      </div>
    </div>
  );
}

export function CoachScreen({ coach }: Pick<PageProps, "coach">) {
  return coach.phase === "setup" ? <Start coach={coach} /> : <Play coach={coach} />;
}
