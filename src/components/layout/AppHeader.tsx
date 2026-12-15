// 헤더 한 줄
//
//   넓은 화면   ································ 판 상태
//   900 이하    ☰ 앱 이름 ·············· 판 상태 · 로그인
//
// 화면 목록과 업데이트 내역은 메뉴에 있다. 넓은 화면은 왼쪽 메뉴(SideNav)이고 앱 이름과
// 로그인도 거기 있다. 폰은 ☰ 로 여는 메뉴 칸(MenuDrawer)이다. ☰ 와 앱 이름은 CSS 가
// 숨기고 보인다(layout.css). 로그인은 한 폭에 한 자리만 그려야 해서 App 이 폭을 보고 고른다.
//
// 높이가 늘 40(터치 44)이다. 이 앱은 남는 세로가 곧 판 크기라,
// 헤더에 무엇이 뜨고 져도 줄 높이는 바뀌지 않아야 한다.
//
// 둘 차례·생각 중은 여기서 말하지 않는다. 대국자 카드가 이미 말한다. 헤더에는 판이
// 규칙에 맞지 않을 때(불러온 기보가 이상할 때)만 짧게 "잘못된 판" 을 건다. 360 폰에서
// 앱 이름·탭과 오른쪽 끝 사이에 남는 자리가 105 라 그보다 긴 말은 두 줄로 떨어진다.
//
// 소리 버튼은 뺐다. 켜고 끄고 싶다는 말이 실제로 나오면 그때 두면 된다 - 아직 아무도
// 쓰지 않는 앱에서 헤더 한 칸은 비싸다.

import { Menu } from "lucide-react";
import { useRef, useState } from "react";

import { MenuDrawer } from "./MenuDrawer";
import type { MenuGroup, ScreenId } from "../../screens";

export interface AccountProps {
  /** 로그인 상태. null 은 아직 확인하는 중이다. */
  loggedIn: boolean | null;
  /** 로그인하러 가는 주소. `useServerGames` 가 준다. */
  loginPath: string;
  /** 서버와 주고받는 중이면 로그아웃을 잠근다(기보 탭의 로그아웃과 같다). */
  busy: boolean;
  onSignOut: () => void;
}

/**
 * 로그인·로그아웃. 넓은 화면은 왼쪽 메뉴 맨 아래, 폰은 헤더 오른쪽 끝과 ☰ 메뉴 칸에 선다.
 *
 * signup 이면 로그인 아래에 회원가입을 같이 세운다. 따로 가입하는 길은 없다 - 구글로 처음
 * 로그인하면 계정이 생긴다. 그래서 회원가입도 같은 구글 로그인으로 간다. 처음 온 사람은
 * '로그인' 을 이미 가입한 사람의 것으로 읽어 지나치므로 이름을 하나 더 둔다.
 *
 * 확인하는 중에는 아무것도 세우지 않는다 - 로그인을 띄웠다가 로그아웃으로 바꾸면 이미
 * 로그인한 사람에게 잘못된 말을 한 번 한 셈이 된다. 로그인은 단추가 아니라 링크다. 구글 동의
 * 화면을 사람이 봐야 해서 쪽 전체가 옮겨간다. 탈퇴는 여기 두지 않는다. 되돌리기 어려워 보이는
 * 일이라 기보 탭에서 한 번 더 묻는다.
 */
export function Account({
  loggedIn,
  loginPath,
  busy,
  onSignOut,
  signup = false,
}: AccountProps & { signup?: boolean }) {
  if (loggedIn === false) {
    return (
      <>
        <a className="top-login" href={loginPath}>
          로그인
        </a>
        {signup && (
          <a className="top-signup" href={loginPath}>
            회원가입
          </a>
        )}
      </>
    );
  }
  if (loggedIn === true) {
    return (
      <button type="button" className="ghost top-logout" onClick={onSignOut} disabled={busy}>
        로그아웃
      </button>
    );
  }
  return null;
}

interface Props {
  /** 판이 규칙에 맞지 않는 까닭들. 있으면 "잘못된 판" 을 건다. 까닭은 화면 읽기 줄(spoken)이 말한다. */
  problems: string[] | null;
  /** 화면 읽기 프로그램에 한 줄로 알릴 판 상태(장군·결과·잘못된 판) */
  spoken: string;
  /** 로그인 상태. 넓은 화면은 왼쪽 메뉴에 서므로 App 이 넘기지 않는다. */
  account?: AccountProps | null;
  /** ☰ 메뉴 칸에 세울 것. 왼쪽 메뉴와 같다. */
  menu: MenuGroup[];
  mode: ScreenId;
  onMode: (mode: ScreenId) => void;
  onUpdates: () => void;
  onNotice: () => void;
}

export function AppHeader({ problems, spoken, account, menu, mode, onMode, onUpdates, onNotice }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);

  // 메뉴를 닫으면 ☰ 로 초점을 돌린다. 키보드로 쓰는 사람이 쪽 맨 처음으로 튕기지 않게.
  const closeMenu = () => {
    setMenuOpen(false);
    menuRef.current?.focus();
  };

  return (
    <header className="top">
      <button
        ref={menuRef}
        type="button"
        className="ghost top-menu"
        aria-label="메뉴 열기"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen(true)}
      >
        <Menu size={24} strokeWidth={2} aria-hidden="true" />
      </button>
      <h1>장기 AI</h1>

      <div className="top-end">
        {problems && <span className="turn-tag">잘못된 판</span>}
        {account && <Account {...account} />}
      </div>

      <p className="sr-only" role="status">
        {spoken}
      </p>

      {menuOpen && (
        <MenuDrawer
          menu={menu}
          mode={mode}
          onMode={onMode}
          onUpdates={onUpdates}
          onNotice={onNotice}
          account={account}
          onClose={closeMenu}
        />
      )}
    </header>
  );
}
