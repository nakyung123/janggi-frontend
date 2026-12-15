// 코치 대국: 진짜 엔진(AI)과 한 수를 두면 그 수의 등급이 서고, AI 의 수가 판에 선다.
//
// 단위 테스트(src/hooks/useCoach.test.tsx, src/App.test.tsx "코치 대국")는 가짜 엔진이다. 진짜 엔진이 내 수의
// 앞뒤 국면을 재고(analyzeOnce) 이어서 AI 의 수를 내는지, 그 사이 엔진에 줄을 세우는 차례가 꼬여 멈추지 않는지,
// 320 폭에서 시작 화면·판·등급 칸이 넘치지 않는지는 여기서 본다. 격리 없는 브라우저(단일 스레드 엔진)에서도
// 돈다(playwright.config.ts).
//
// Given 폰 폭 320, 배포용 빌드
// When  ☰ 메뉴를 연다                          Then 연습 아래 코치 대국이 선다
// When  코치 대국 → 18급 → [초로 두기]          Then 판이 서고 내 기물을 둘 수 있다
// When  졸 한 수(73 → 63)                       Then 판 옆 칸에 등급 이름 하나(최선수·좋은 수·아쉬운 수·큰 실수)
// When  큰 실수로 멈췄으면 [그대로 두기]         Then AI 의 수가 판에 서고 다시 내 차례
// 내내: 잡히지 않은 스크립트 오류가 없고, 가로 스크롤이 없다.
//
// 등급이 무엇인지는 엔진 평가에 달려서 따지지 않는다 - 넷 가운데 하나가 서는지만 본다.

import { expect, type Page } from "@playwright/test";
import { AppPage, ENGINE_WAIT, test } from "./app-page";

/** 판에 선 기물(칸 이름 "43 한 병" 들)을 한 줄로. 수가 판에 섰는지 볼 때 쓴다(e2e/endgame.spec.ts 와 같다). */
async function 판(page: Page): Promise<string> {
  const names = await page
    .getByRole("grid", { name: "장기판" })
    .getByRole("gridcell", { name: / (초|한) / })
    .evaluateAll((cells) => cells.map((c) => c.getAttribute("aria-label") ?? ""));
  return names.sort().join(",");
}

test("코치 대국에서 한 수를 두면 등급이 서고 AI 의 수가 판에 선다", async ({ page }) => {
  test.setTimeout(240_000);
  const app = new AppPage(page);

  await test.step("☰ 메뉴의 연습 아래 코치 대국이 서고, 누르면 시작 화면이 선다", async () => {
    await page.goto("/");
    await page.getByRole("button", { name: "메뉴 열기" }).click();
    const nav = page.getByRole("dialog", { name: "메뉴" }).getByRole("navigation", { name: "모드" });
    await nav.getByRole("button", { name: "연습", exact: true }).click();
    await nav.getByRole("button", { name: "코치 대국", exact: true }).click();
    await expect(page.getByRole("heading", { level: 2, name: "코치 대국" })).toBeVisible();
    await app.noHorizontalScroll();
  });

  await test.step("18급을 고르고 [초로 두기]를 누르면 판이 서고 내 기물을 둘 수 있다", async () => {
    await page.getByRole("combobox", { name: /상대 급수/ }).click();
    await page.getByRole("option", { name: /^18급/ }).click();
    const 초로 = page.getByRole("button", { name: "초로 두기" });
    await expect(초로).toBeEnabled({ timeout: ENGINE_WAIT });
    await 초로.click();
    await expect(page.getByText("초 · 18급 AI와 둡니다", { exact: false })).toBeVisible();
    await expect(app.hint).toBeEnabled({ timeout: ENGINE_WAIT });
    await app.noHorizontalScroll();
  });

  await test.step("졸 한 수를 두면 판 옆 칸에 등급 이름이 서고, AI 의 수가 판에 선다", async () => {
    const 앞판 = await 판(page);
    await app.tapAt("73");
    await app.tapAt("63");
    await expect.poll(() => 판(page), { timeout: ENGINE_WAIT }).not.toBe(앞판);
    const 내수뒤 = await 판(page);

    const 등급 = page.locator(".coach-panel").getByText(/최선수|좋은 수|아쉬운 수|큰 실수/).first();
    await expect(등급).toBeVisible({ timeout: ENGINE_WAIT });
    await app.noHorizontalScroll();

    const 그대로 = page.getByRole("button", { name: "그대로 두기" });
    if (await 그대로.isVisible()) await 그대로.click();

    await expect.poll(() => 판(page), { timeout: ENGINE_WAIT }).not.toBe(내수뒤);
    await expect(page.getByText("내 차례", { exact: true })).toBeVisible({ timeout: ENGINE_WAIT });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await app.noHorizontalScroll();
  });

  expect(app.errors, "잡히지 않은 스크립트 오류").toEqual([]);
});
