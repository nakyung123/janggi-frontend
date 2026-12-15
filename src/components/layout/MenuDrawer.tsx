// 폰의 메뉴 칸 - 헤더 왼쪽 위 ☰ 를 누르면 왼쪽에서 나온다. 왼쪽 메뉴(SideNav.tsx)와 같이 쓰는 조각도
// 여기 있다
//
//   ✕  장기 AI
//   대국                       누르면 바로 그 화면
//   문제 · 배우기 · …     ⌄     누르면 그 자리 아래로 항목이 펼쳐진다
//   ───────────
//   로그인 · 회원가입 / 로그아웃
//   정보                  ⌄     업데이트 내역 · 고지 · 개인정보처리방침
//
// 폭 900 이하에서만 쓴다. 넓은 화면은 같은 묶음이 왼쪽 메뉴에 늘 서 있다.
//
// 폰은 옆으로 펼칠 자리가 없어 묶음을 그 자리 아래로 펼친다. 한 번에 한 묶음만 펼친다 - 다
// 펼치면 항목이 17개라 칸이 화면 두 배로 길어진다. 열 때는 지금 화면이 든 묶음을 펼쳐 둔다.
//
// 항목을 누르면 그 일을 하고 닫힌다. 화면을 옮기는 일은 왼쪽 메뉴와 같은 함수를 부르므로
// 복기가 도는 동안 화면을 못 옮기는 규칙도 그대로 따른다.

import { BookOpen, ChevronDown, Info, Puzzle, ScrollText, Swords, Target, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Account } from "./AppHeader";
import type { AccountProps } from "./AppHeader";
import type { GroupId, MenuGroup, ScreenId } from "../../screens";

const ICONS: Record<GroupId, LucideIcon> = {
  play: Swords,
  puzzle: Puzzle,
  learn: BookOpen,
  practice: Target,
  record: ScrollText,
};

/** 묶음 아이콘. 옆에 늘 묶음 이름이 서므로 화면 읽기에는 숨긴다. */
export function GroupIcon({ id }: { id: GroupId | "info" }) {
  const Icon = id === "info" ? Info : ICONS[id];
  return (
    <span className="nav-icon" aria-hidden="true">
      <Icon size={24} strokeWidth={2} />
    </span>
  );
}

interface MoreProps {
  onUpdates: () => void;
  onNotice: () => void;
  /** 개인정보처리방침을 누른 뒤(새 탭으로 열린다). 펼친 칸은 이때 닫는다. */
  onPrivacy?: () => void;
}

/** '정보' 를 펼치면 서는 세 줄. 왼쪽 메뉴와 폰 메뉴 칸이 같이 쓴다. */
export function MenuMore({ onUpdates, onNotice, onPrivacy }: MoreProps) {
  return (
    <div className="menu-more">
      <button type="button" className="menu-sub" onClick={onUpdates}>
        업데이트 내역
      </button>
      <button type="button" className="menu-sub" onClick={onNotice}>
        고지
      </button>
      {/* 새 탭으로 연다. 같은 탭으로 가면 두던 판을 떠나게 된다(기보 탭의 링크와 같다). */}
      <a
        className="menu-sub"
        href="/privacy/"
        target="_blank"
        rel="noopener noreferrer"
        onClick={onPrivacy}
      >
        개인정보처리방침
      </a>
    </div>
  );
}

/** 한 묶음의 항목들. 왼쪽 메뉴에서 펼친 칸과 폰 메뉴 칸이 같이 쓴다. */
export function MenuItems({
  group,
  mode,
  onMode,
}: {
  group: MenuGroup;
  mode: ScreenId;
  onMode: (mode: ScreenId) => void;
}) {
  return (
    <>
      {group.items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={"menu-item" + (mode === item.id ? " active" : "")}
          aria-current={mode === item.id ? "page" : undefined}
          onClick={() => onMode(item.id)}
        >
          {item.label}
        </button>
      ))}
    </>
  );
}

interface Props {
  menu: MenuGroup[];
  mode: ScreenId;
  onMode: (mode: ScreenId) => void;
  onUpdates: () => void;
  onNotice: () => void;
  /** 로그인·회원가입 / 로그아웃. 없으면 그 줄을 그리지 않는다. */
  account?: AccountProps | null;
  onClose: () => void;
}

export function MenuDrawer({ menu, mode, onMode, onUpdates, onNotice, account, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);
  /** 펼친 묶음. 처음에는 지금 화면이 든 묶음이다. */
  const [openId, setOpenId] = useState<GroupId | "info" | null>(
    () => menu.find((g) => g.items.length > 1 && g.items.some((i) => i.id === mode))?.id ?? null,
  );

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  // Esc 로 닫는다(가운데 창들과 같다).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  /** 그 일을 하고 닫는다. */
  const then =
    <A extends unknown[]>(run: (...args: A) => void) =>
    (...args: A) => {
      onClose();
      run(...args);
    };
  const toggle = (id: GroupId | "info") => setOpenId(openId === id ? null : id);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label="메뉴"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-head">
          <button
            ref={closeRef}
            type="button"
            className="ghost drawer-close"
            aria-label="메뉴 닫기"
            onClick={onClose}
          >
            <X size={24} strokeWidth={2} aria-hidden="true" />
          </button>
          <span className="drawer-name">장기 AI</span>
        </div>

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
                  onClick={then(() => onMode(g.items[0].id))}
                >
                  <GroupIcon id={g.id} />
                  {g.label}
                </button>
              );
            }
            const open = openId === g.id;
            return (
              <div key={g.id} className="drawer-group">
                <button
                  type="button"
                  className={className + (open ? " open" : "")}
                  aria-expanded={open}
                  onClick={() => toggle(g.id)}
                >
                  <GroupIcon id={g.id} />
                  {g.label}
                  <ChevronDown className="nav-more" size={20} strokeWidth={2} aria-hidden="true" />
                </button>
                {open && (
                  <div className="drawer-items" role="group" aria-label={g.label}>
                    <MenuItems group={g} mode={mode} onMode={then(onMode)} />
                  </div>
                )}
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
          <div className="drawer-group">
            <button
              type="button"
              className={"nav-group" + (openId === "info" ? " open" : "")}
              aria-expanded={openId === "info"}
              onClick={() => toggle("info")}
            >
              <GroupIcon id="info" />
              정보
              <ChevronDown className="nav-more" size={20} strokeWidth={2} aria-hidden="true" />
            </button>
            {openId === "info" && (
              <div className="drawer-items" role="group" aria-label="정보">
                <MenuMore onUpdates={then(onUpdates)} onNotice={then(onNotice)} onPrivacy={onClose} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
