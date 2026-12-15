// @vitest-environment jsdom
//
// 메뉴 목록(screens.ts) - 한 줄을 넣으면 폰 메뉴와 왼쪽 메뉴에 다 뜨고, 누르면 그 화면이 선다
//
// 새 화면을 더하는 세션은 이 목록에 한 줄만 넣고 App.tsx 를 건드리지 않는다. 그 약속이
// 깨지면(어느 한 메뉴가 목록 대신 제 목록을 들면) 한쪽에만 화면이 뜬다. 넓은 화면에서
// 보면 멀쩡하고 폰에서만 갈 길이 없어지는 식이라, 눈으로는 놓치기 쉽다.
//
// 여기서는 진짜 목록 뒤에 임시 화면 둘(같은 묶음)을 붙여 App 을 띄운다. 기대하는 메뉴는
// 목록에서 만든다(menuOf) - 다른 세션이 목록에 화면을 더해도 이 시험은 고치지 않는다.
// 어느 폭에서 어느 메뉴가 보이는지는 CSS 가 정하고 jsdom 은 CSS 를 읽지 않는다 - 그래서 두
// 메뉴가 다 붙어 있고, 각각 안에서 찾는다. 왼쪽 메뉴의 옆으로 펼친 칸은 늘 붙어 있고(CSS 가
// 숨긴다), 폰 메뉴 칸은 묶음을 눌러 펼쳐야 항목이 붙는다.

import "./test/browser";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { writeStored } from "./hooks/usePersisted";
import type { ArchivedGame } from "./janggi/archive";
import { START_FEN } from "./janggi/board";
import { nextEntry, startHistory } from "./janggi/history";
import { GROUPS, SCREENS, menuOf } from "./screens";
import type { Screen } from "./screens";
import { FakeEngine } from "./test/fakeEngine";

vi.mock("./engine/engine", async () => ({
  JanggiEngine: (await import("./test/fakeEngine")).FakeEngine,
}));

vi.mock("./report/events", () => ({ track: () => {} }));

/*
 * 엔진 상태를 시험마다 바꿔 끼운다. 진짜 훅은 늘 부른다(훅 순서를 지키려고). 덮을 값이
 * 없으면 진짜 값이 그대로 나간다. 가짜 엔진을 늦추거나 실패시키는 길은 쓰지 않았다 -
 * useEngine 은 엔진을 모듈에 한 번 만들어 두어서 앞 시험이 띄운 엔진이 그대로 남는다.
 */
const 엔진덮기 = vi.hoisted(() => ({ state: null as null | { status: "loading" | "error"; error: string | null } }));
vi.mock("./engine/useEngine", async (importOriginal) => {
  const real = await importOriginal<typeof import("./engine/useEngine")>();
  return {
    ...real,
    useEngine: () => {
      const got = real.useEngine();
      const over = 엔진덮기.state;
      return over ? { ...got, engine: null, progress: null, evalMode: null, ...over } : got;
    },
  };
});

vi.mock("./screens", async (importOriginal) => {
  const real = await importOriginal<typeof import("./screens")>();
  return {
    ...real,
    SCREENS: [
      ...real.SCREENS,
      { id: "temp-a", group: "learn", label: "임시 하나", Component: () => <p>임시 하나 화면</p> },
      { id: "temp-b", group: "learn", label: "임시 둘", Component: () => <p>임시 둘 화면</p> },
    ],
  };
});

beforeEach(() => {
  localStorage.clear();
  FakeEngine.current.reset();
  엔진덮기.state = null;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function start() {
  render(<App />);
  // 엔진이 뜨면 대국 패널이 선다.
  await waitFor(() => expect(screen.getByRole("button", { name: "새 대국" })).toBeTruthy());
}

const 왼쪽메뉴 = () => screen.getByRole("complementary", { name: "왼쪽 메뉴" });
function 폰메뉴() {
  fireEvent.click(screen.getByRole("button", { name: "메뉴 열기" }));
  return screen.getByRole("dialog", { name: "메뉴" });
}
/** 폰 메뉴 칸을 열고, 항목이 든 묶음을 펼쳐(닫혀 있으면) 그 항목을 누른다. */
function 폰메뉴로(name: string) {
  const menu = 폰메뉴();
  if (!within(menu).queryByRole("button", { name })) {
    const g = menuOf(SCREENS).find((g) => g.items.some((i) => i.label === name))!;
    fireEvent.click(within(menu).getByRole("button", { name: g.label }));
  }
  fireEvent.click(within(menu).getByRole("button", { name }));
}
const 모드 = (box: HTMLElement) => within(box).getByRole("navigation", { name: "모드" });
/** 펼치는 묶음 줄(aria-expanded 가 있다)의 이름들. */
const 묶음줄 = (box: HTMLElement) =>
  Array.from(모드(box).querySelectorAll("[aria-expanded]")).map((b) => b.textContent);
/** 누르면 화면이 서는 줄 - 펼친 항목과, 항목이 하나뿐인 묶음 줄. */
const 항목들 = (box: HTMLElement) =>
  Array.from(모드(box).querySelectorAll(".menu-item, .nav-group:not([aria-expanded])")).map(
    (b) => b.textContent,
  );

describe("메뉴 목록에 한 줄", () => {
  it("목록의 화면이 폰 메뉴와 왼쪽 메뉴에 같은 순서로 다 뜬다", async () => {
    await start();
    const 기대 = menuOf(SCREENS).flatMap((g) => g.items.map((i) => i.label));
    expect(기대).toEqual(expect.arrayContaining(["대국", "기보", "임시 하나", "임시 둘"]));
    expect(항목들(왼쪽메뉴())).toEqual(기대);

    // 폰 메뉴 칸은 한 번에 한 묶음만 펼친다. 묶음마다 펼쳐 모은다.
    const 폰 = 폰메뉴();
    const 모은것: (string | null)[] = [];
    for (const g of menuOf(SCREENS)) {
      if (g.items.length === 1) {
        모은것.push(within(모드(폰)).getByRole("button", { name: g.label }).textContent);
        continue;
      }
      fireEvent.click(within(폰).getByRole("button", { name: g.label }));
      모은것.push(
        ...Array.from(within(폰).getByRole("group", { name: g.label }).querySelectorAll(".menu-item")).map(
          (b) => b.textContent,
        ),
      );
      fireEvent.click(within(폰).getByRole("button", { name: g.label }));
    }
    expect(모은것).toEqual(기대);
  });

  it("항목이 둘 이상인 묶음만 펼치는 줄로 두 메뉴에 선다", async () => {
    await start();
    const 기대 = menuOf(SCREENS).flatMap((g) => (g.items.length > 1 ? [g.label] : []));
    // 임시 화면 둘이 같은 묶음이라 적어도 그 이름은 선다.
    expect(기대).toContain("배우기");
    expect(묶음줄(왼쪽메뉴())).toEqual(기대);
    expect(묶음줄(폰메뉴())).toEqual(기대);
  });

  it("왼쪽 메뉴에서 누르면 그 화면이 서고 판은 내려가며, 대국을 누르면 판이 돌아온다", async () => {
    await start();
    fireEvent.click(within(왼쪽메뉴()).getByRole("button", { name: "임시 하나" }));
    expect(screen.getByText("임시 하나 화면")).toBeTruthy();
    expect(screen.queryByRole("grid", { name: "장기판" })).toBeNull();
    expect(within(왼쪽메뉴()).getByRole("button", { name: "임시 하나" }).getAttribute("aria-current")).toBe("page");

    fireEvent.click(within(왼쪽메뉴()).getByRole("button", { name: "대국" }));
    expect(screen.queryByText("임시 하나 화면")).toBeNull();
    expect(screen.getByRole("grid", { name: "장기판" })).toBeTruthy();
  });

  it("폰 메뉴에서 누르면 그 화면이 서고 메뉴는 닫힌다", async () => {
    await start();
    폰메뉴로("임시 둘");
    expect(screen.getByText("임시 둘 화면")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "메뉴" })).toBeNull();
  });
});

describe("엔진이 뜨기 전", () => {
  it("내려받는 동안에도 메뉴가 서고, 목록 화면은 엔진을 기다리지 않고 열린다", () => {
    엔진덮기.state = { status: "loading", error: null };
    render(<App />);
    expect(screen.getByText(/준비 중/)).toBeTruthy();
    expect(screen.queryByRole("grid", { name: "장기판" })).toBeNull();

    fireEvent.click(within(왼쪽메뉴()).getByRole("button", { name: "임시 하나" }));
    expect(screen.getByText("임시 하나 화면")).toBeTruthy();
    expect(screen.queryByText(/준비 중/)).toBeNull();

    fireEvent.click(within(왼쪽메뉴()).getByRole("button", { name: "대국" }));
    expect(screen.getByText(/준비 중/)).toBeTruthy();
  });

  it("엔진을 띄우지 못해도 목록 화면은 열리고, 판 자리에는 실패 글이 남는다", () => {
    엔진덮기.state = { status: "error", error: "메모리가 모자랍니다." };
    // 실패 화면의 진단 줄이 읽는다. jsdom 에는 없다.
    vi.stubGlobal("crossOriginIsolated", false);
    render(<App />);
    expect(screen.getByText("장기판을 띄우지 못했습니다.")).toBeTruthy();
    expect(screen.queryByRole("grid", { name: "장기판" })).toBeNull();

    폰메뉴로("임시 둘");
    expect(screen.getByText("임시 둘 화면")).toBeTruthy();

    // 기보 자리도 판 자리다. 엔진 없이 빈 판이나 목록으로 때우지 않는다.
    fireEvent.click(within(왼쪽메뉴()).getByRole("button", { name: "기보" }));
    expect(screen.getByText("장기판을 띄우지 못했습니다.")).toBeTruthy();
  });
});

describe("복기가 도는 동안", () => {
  /** 기보 목록에 끝난 판 하나(초가 한 수 두고 기권). 엔진이 하나라 복기가 도는 동안은 다른 화면이 쓸 수 없다. */
  function 끝난판(): ArchivedGame {
    const history = startHistory(START_FEN);
    history.push(nextEntry(START_FEN, "a4", "a5"));
    return {
      id: "g1",
      endedAt: Date.now(),
      mySide: "cho",
      levelId: "k12",
      levelName: "12급",
      variant: "janggi",
      result: { kind: "resign", winner: "han" },
      history,
      reviewed: null,
    };
  }

  it("두 메뉴 어디서 눌러도 화면을 옮기지 않고, 복기가 끝나면 옮긴다", async () => {
    writeStored("games", [끝난판()]);
    await start();
    fireEvent.click(within(왼쪽메뉴()).getByRole("button", { name: "기보" }));
    const 판카드 = within(screen.getByRole("region", { name: "지난 판" })).getAllByRole("listitem")[0];
    fireEvent.click(within(판카드).getByRole("button"));
    FakeEngine.current.holdOnce = true;
    fireEvent.click(await screen.findByRole("button", { name: "복기 시작" }));
    const 중단 = await screen.findByRole("button", { name: /중단/ });

    fireEvent.click(within(왼쪽메뉴()).getByRole("button", { name: "대국" }));
    폰메뉴로("임시 하나");
    expect(screen.queryByText("임시 하나 화면")).toBeNull();
    expect(screen.queryByRole("button", { name: "새 대국" })).toBeNull();
    expect(중단.isConnected).toBe(true);
    expect(within(왼쪽메뉴()).getByRole("button", { name: "기보" }).getAttribute("aria-current")).toBe("page");

    await act(async () => FakeEngine.current.releaseOnce());
    await waitFor(() => expect(screen.queryByRole("button", { name: /중단/ })).toBeNull());
    fireEvent.click(within(왼쪽메뉴()).getByRole("button", { name: "임시 하나" }));
    expect(screen.getByText("임시 하나 화면")).toBeTruthy();
  });
});

describe("menuOf", () => {
  const 화면 = (id: string, group: Screen["group"]): Screen => ({
    id,
    group,
    label: id,
    Component: () => null,
  });

  it("묶음 순서(GROUPS)대로 서고, 항목이 없는 묶음은 빠진다", () => {
    const menu = menuOf([화면("기보", "record"), 화면("기물", "learn"), 화면("규칙", "learn")]);
    expect(GROUPS.map((g) => g.id)).toEqual(["play", "puzzle", "learn", "practice", "record"]);
    expect(menu).toEqual([
      {
        id: "learn",
        label: "배우기",
        items: [
          { id: "기물", label: "기물" },
          { id: "규칙", label: "규칙" },
        ],
      },
      { id: "record", label: "기록", items: [{ id: "기보", label: "기보" }] },
    ]);
  });

  it("코치 대국은 연습 묶음에 서고, 대국 묶음은 항목 하나 그대로다", () => {
    // 사용자가 정한 자리(2026-12-15): 연습 묶음(분석판·끝내기·국면 연습 옆). 대국 묶음에 넣으면 바로 가던
    // "대국" 이 펼치는 줄로 바뀐다.
    const menu = menuOf(SCREENS);
    expect(menu.find((g) => g.id === "practice")?.items.map((i) => i.label)).toEqual([
      "분석판",
      "끝내기",
      "국면 연습",
      "코치 대국",
    ]);
    expect(menu.find((g) => g.id === "play")?.items).toEqual([{ id: "play", label: "대국" }]);
  });
});
