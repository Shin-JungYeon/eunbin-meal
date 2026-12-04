// AI 프롬프트에 넣을 텍스트를 다듬는 순수 유틸. 참고 레시피/좋아하는 메뉴처럼 "저장된 걸 추려서
// 프롬프트 힌트로 넣는" 기능들이 공유한다.

/** 연속된 공백/줄바꿈을 한 칸으로 합친다 */
export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

const SENTENCE_END = /[.!?]/;

/** 글자 수가 max를 넘으면 자르되, 단어·문장 중간에서 뚝 끊기지 않도록 자연스러운 경계를 찾는다.
 *  1) 자른 범위 안의 마지막 문장부호(.!?) 뒤에서 끊고, 2) 없으면 마지막 공백 앞에서 끊고,
 *  3) 그것도 없으면(공백 없는 긴 한 덩어리) 글자 수로 그냥 자른다. */
export function truncateNatural(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  for (let i = slice.length - 1; i >= 0; i--) {
    if (SENTENCE_END.test(slice[i])) return slice.slice(0, i + 1);
  }
  const lastSpace = slice.lastIndexOf(' ');
  return lastSpace > 0 ? slice.slice(0, lastSpace) : slice;
}
