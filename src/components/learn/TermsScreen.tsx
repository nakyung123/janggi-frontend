// 용어 - 처음 두는 사람이 만나는 말. 고르면 판이 그 장면을 보여 준다
//
// 장면과 뜻은 lessonScenes.ts 에 있다. 규칙 화면과 같은 장면(장군·빅장 …)은 그것을 같이 쓴다.
// 판으로 보일 것이 없는 말(빅·일수불퇴 …)은 처음 차림을 두고 뜻만 바꾼다.

import { LessonSlides } from "./LessonSlides";
import { TERM_LESSONS } from "./lessonScenes";

export function TermsScreen() {
  return <LessonSlides title="용어" lessons={TERM_LESSONS} mode="list" lead="말을 누르면 판에서 보여 줍니다." />;
}
