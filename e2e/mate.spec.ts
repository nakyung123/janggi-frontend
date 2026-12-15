// 외통 문제: 메뉴에서 열고 1수 문제 하나를 풀어, 목록에 푼 표시가 서고 새로고침 뒤에도 남는다.
//
// 외통 문제 화면은 엔진을 쓰지 않는다(둘 수 있는 수는 문제 데이터에 있다). 그래서 엔진이 뜨기를
// 기다리지 않고 바로 메뉴를 연다. 단위 테스트(src/components/mate/mate.test.tsx)는 jsdom 이라 CSS 를
// 읽지 않고 브라우저 저장소도 가짜다 - 배포용 빌드의 진짜 화면에서 판이 눌리고, 푼 기록이 진짜
// localStorage 에 남아 새로고침을 넘기고, 320 폭에서 넘치지 않는지는 여기서 본다.
//
// 정답은 문제 데이터에서 읽는다. 데이터를 다시 만들어 순서가 바뀌어도 이 시험은 고치지 않는다.
//
// Given 폰 폭 320, 배포용 빌드, 빈 브라우저 저장소
// When  ☰ 메뉴에서 외통 문제를 열고 1수 길의 1번으로 [1번 풀기]   Then 문제 판이 선다
// When  정답 수를 둔다                                         Then "외통입니다. 풀었습니다." 가 선다
// When  목록으로 돌아간다                                       Then 1번 칸에 "풂" 이 서고 "1 / 21 풂" 이 된다
// When  새로고침하고 외통 문제를 다시 연다                         Then 1번 칸에 "풂" 이 그대로 있다
// 내내: 잡히지 않은 스크립트 오류가 없고, 가로 스크롤이 없다.

import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import type { MatePuzzle } from "../src/janggi/mate";
import { splitMove, toJanggiCoord } from "../src/janggi/notation";
import { AppPage, test } from "./app-page";

// src/janggi/mate.ts 를 가져오지 않고 데이터 파일을 직접 읽는다. 시험은 Node 의 ESM 으로 도는데,
// 거기서 JSON 을 가져오려면 import 속성(type: json)이 필요하고 앱 코드(번들러가 읽는다)는 그것을 쓰지 않는다.
const MATES: MatePuzzle[] = JSON.parse(readFileSync(new URL("../src/janggi/mates.json", import.meta.url), "utf8"));
const 첫문제 = MATES.find((p) => p.n === 1)!;

/** 1수 문제의 번호 길. 외통 문제 화면은 1수 칸이 골라진 채로 열린다. */
const 목록 = (page: Page) => page.getByRole("list", { name: "1수 외통" });
const 첫줄 = (page: Page) => 목록(page).getByRole("button", { name: /^1번(,|$)/ });

test("1수 외통 문제를 풀면 목록에 푼 표시가 서고 새로고침 뒤에도 남는다", async ({ page }) => {
  const app = new AppPage(page);

  await test.step("☰ 메뉴에서 외통 문제를 열고 1수 외통 1번을 연다", async () => {
    await page.goto("/");
    await app.openScreen("외통 문제");
    await expect(page.getByRole("heading", { level: 2, name: "외통 문제" })).toBeVisible();
    await expect(첫줄(page)).toHaveAccessibleName("1번");
    await app.noHorizontalScroll();

    await 첫줄(page).click();
    await page.getByRole("button", { name: "1번 풀기" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "1수 외통 · 1번" })).toBeVisible();
    await expect(page.getByText("1수 안에 외통을 거세요.")).toBeVisible();
    await app.noHorizontalScroll();
  });

  await test.step("정답 수를 두면 외통이 되고 푼 것이 된다", async () => {
    const { from, to } = splitMove(첫문제.line[0]);
    // 폰은 쪽이 구른다. 누를 교차점을 화면 안으로 들인다(누르는 것은 사람과 같은 자리다).
    for (const square of [from, to]) {
      const cell = page
        .getByRole("grid", { name: "장기판" })
        .getByRole("gridcell", { name: new RegExp(`^${toJanggiCoord(square)}( |$)`) });
      await cell.scrollIntoViewIfNeeded();
      await app.tapAt(toJanggiCoord(square));
    }
    await expect(page.getByText("외통입니다. 풀었습니다.")).toBeVisible();
    await expect(page.getByRole("button", { name: "다음 문제" })).toBeVisible();
    await app.noHorizontalScroll();
  });

  await test.step("목록으로 돌아가면 1번에 푼 표시가 선다", async () => {
    await app.backToList.click();
    await expect(첫줄(page)).toHaveAccessibleName("1번, 풂");
    await expect(page.locator(".mate-count")).toHaveText("1 / 21 풂");
  });

  await test.step("새로고침한 뒤 다시 열어도 푼 표시가 남아 있다", async () => {
    await page.reload();
    await app.openScreen("외통 문제");
    await expect(첫줄(page)).toHaveAccessibleName("1번, 풂");
    await app.noHorizontalScroll();
  });

  expect(app.errors, "잡히지 않은 스크립트 오류").toEqual([]);
});
