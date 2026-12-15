// 규칙 - 상차림 · 궁성 · 장군 · 멍군 · 외통 · 한수쉼 · 빅장 · 덤과 점수를 한 장씩 판으로 넘긴다
//
// 장면과 글은 lessonScenes.ts 에 있다. 기물이 움직이는 법은 기물 화면이 맡는다.

import { LessonSlides } from "./LessonSlides";
import { RULE_LESSONS } from "./lessonScenes";

export function RulesScreen() {
  return <LessonSlides title="규칙" lessons={RULE_LESSONS} mode="slides" />;
}
