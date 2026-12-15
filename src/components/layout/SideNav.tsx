// 왼쪽 메뉴 - 넓은 화면(900 초과)에서 화면 왼쪽에 늘 서 있다
//
//   장기 AI
//   대국                    누르면 바로 그 화면
//   문제 · 배우기 · …  >     올리거나 누르면 옆으로 항목이 펼쳐진다
//   ···
//   로그인 · 회원가입 / 로그아웃
//   정보               >     업데이트 내역 · 고지 · 개인정보처리방침이 옆으로 펼쳐진다
//
// 항목 17개를 한 줄로 세우면 세로 900 창에서도 아래가 잘렸다. 그래서 묶음 다섯만 세우고 항목은
// 옆으로 펼친다(chess.com 과 같은 짜임). 폭 900 이하에서는 CSS 가 숨기고 아래 탭(TabBar)이 선다.
//
// 펼치는 길은 셋이다. 마우스는 올리면, 손가락과 키보드는 누르면 펼쳐진다. 누름은 늘 펼치기만
// 한다 - 마우스로 올려 이미 펼쳐진 것을 누르면 닫혀 버리는 일이 없게.

import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, FocusEvent } from "react";

import { Account } from "./AppHeader";
import type { AccountProps } from "./AppHeader";
import { GroupIcon, MenuItems, MenuMore } from "./MenuDrawer";
import type { GroupId, MenuGroup, ScreenId } from "../../screens";

interface Props {
  menu: MenuGroup[];
  mode: ScreenId;
  onMode: (mode: ScreenId) => void;
  onUpdates: () => void;
  onNotice: () => void;
  /** 맨 아래에 세울 로그인·회원가입 / 로그아웃. 폰에서는 헤더에 서므로 App 이 넘기지 않는다. */
  account?: AccountProps | null;
}

/** 펼칠 수 있는 줄. 묶음들과 맨 아래 '정보'. */
type FlyId = GroupId | "info";

/** '정보' 를 펼치면 서는 줄 수(업데이트 내역 · 고지 · 개인정보처리방침). */
const INFO_ROWS = 3;

/**
 * 다른 묶음으로 바꾸거나 닫기까지 기다리는 시간. 펼친 칸의 아래쪽 항목으로 비스듬히 가는 길에
 * 바로 아래 묶음을 스친다. 바로 바꾸면 가려던 칸이 사라진다.
 */
const HOVER_MS = 140;

export function SideNav({ menu, mode, onMode, onUpdates, onNotice, account }: Props) {
  const [openId, setOpenId] = useState<FlyId | null>(null);
  /** 펼친 칸이 설 높이. 메뉴 칸이 구를 수 있어(낮은 창) 화면 기준으로 세운다. */
  const [top, setTop] = useState(0);
  const navRef = useRef<HTMLElement>(null);
  const timer = useRef(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const rowsOf = (id: FlyId) =>
    id === "info" ? INFO_ROWS : (menu.find((g) => g.id === id)?.items.length ?? 0);

  const show = (id: FlyId, wrap: HTMLElement) => {
    window.clearTimeout(timer.current);
    // 항목 48, 위아래 8. 화면 아래로 넘치면 그만큼 올린다.
    const height = rowsOf(id) * 48 + 16;
    setTop(Math.max(8, Math.min(wrap.getBoundingClientRect().top, window.innerHeight - height - 8)));
    setOpenId(id);
  };
  const later = (run: () => void) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(run, HOVER_MS);
  };
  /** 펼친 칸의 항목을 누른 뒤. 칸을 접고 그 일을 한다. */
  const pick =
    <A extends unknown[]>(run: (...args: A) => void) =>
    (...args: A) => {
      window.clearTimeout(timer.current);
      setOpenId(null);
      run(...args);
    };

  /** 펼칠 수 있는 줄을 감싼 칸이 받는 것. 마우스는 올리면 펼치고 벗어나면 접는다. */
  const wrapProps = (id: FlyId) => ({
    className: "nav-wrap",
    onPointerEnter: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== "mouse") return;
      const wrap = e.currentTarget;
      if (openId === null || openId === id) show(id, wrap);
      else later(() => show(id, wrap));
    },
    onPointerLeave: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse") later(() => setOpenId(null));
    },
    onBlur: (e: FocusEvent<HTMLDivElement>) => {
      // 키보드로 이 줄을 벗어나면 접는다. 바깥을 누른 것은 아래의 pointerdown 이 맡는다.
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpenId(null);
    },
  });

  // 펼친 채로 바깥을 누르거나 Esc 를 누르면 접는다.
  useEffect(() => {
    if (!openId) return;
    const onDown = (e: PointerEvent) => {
      if (!navRef.current?.contains(e.target as Node)) setOpenId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      navRef.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
      setOpenId(null);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openId]);

  return (
    <aside className="side-nav" aria-label="왼쪽 메뉴" ref={navRef}>
      <p className="side-name">장기 AI</p>
      <nav className="nav-groups" aria-label="모드">
        {menu.map((g) => {
          const here = g.items.some((i) => i.id === mode);
          const className = "nav-group" + (here ? " active" : "");
          if (g.items.length === 1) {
            return (
              <button
                key={g.id}
                type="button"
                className={className}
                aria-current={here ? "page" : undefined}
                onClick={() => onMode(g.items[0].id)}
              >
                <GroupIcon id={g.id} />
                {g.label}
              </button>
            );
          }
          const open = openId === g.id;
          return (
            <div key={g.id} {...wrapProps(g.id)}>
              <button
                type="button"
                className={className + (open ? " open" : "")}
                aria-expanded={open}
                onClick={(e) => show(g.id, e.currentTarget.parentElement as HTMLElement)}
              >
                <GroupIcon id={g.id} />
                {g.label}
                <ChevronRight className="nav-more" size={20} strokeWidth={2} aria-hidden="true" />
              </button>
              <div
                className={"nav-fly" + (open ? " open" : "")}
                role="group"
                aria-label={g.label}
                style={{ top }}
              >
                <MenuItems group={g} mode={mode} onMode={pick(onMode)} />
              </div>
            </div>
          );
        })}
      </nav>

      <div className="side-foot">
        {account && (
          <div className="side-account">
            <Account {...account} signup />
          </div>
        )}
        <div {...wrapProps("info")}>
          <button
            type="button"
            className={"nav-group" + (openId === "info" ? " open" : "")}
            aria-expanded={openId === "info"}
            onClick={(e) => show("info", e.currentTarget.parentElement as HTMLElement)}
          >
            <GroupIcon id="info" />
            정보
            <ChevronRight className="nav-more" size={20} strokeWidth={2} aria-hidden="true" />
          </button>
          <div
            className={"nav-fly" + (openId === "info" ? " open" : "")}
            role="group"
            aria-label="정보"
            style={{ top }}
          >
            <MenuMore
              onUpdates={pick(onUpdates)}
              onNotice={pick(onNotice)}
              onPrivacy={pick(() => {})}
            />
          </div>
        </div>
      </div>
    </aside>
  );
}
