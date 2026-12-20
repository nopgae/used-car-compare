import { describe, expect, it } from "vitest";
import { DOC_CASES } from "../eval/docs-cases.ts";
import { docIndex } from "./docs.ts";
import { buildIndex, search, splitSections, tokens, verifyQuote } from "./docsearch.ts";

const md = "---\nname: x\n---\n# 제목\n머리말\n## 검증\n**왜 이렇게 했나**\n누수를 막으려고 과거만 썼습니다.\n```bash\n# 코드 안 주석\n```\n## 한계\n상태 정보가 없습니다.";

describe("docsearch", () => {
  it("절 나누기: 제목·굵은 소제목에서 자르고 코드 블록 속 #과 머리 정보는 무시", () => {
    expect(splitSections("a.md", md).map((s) => s.heading)).toEqual(["제목", "검증 › 왜 이렇게 했나", "한계"]);
  });
  it("조사 떼기: '낙찰가를'과 '낙찰가'가 같은 낱말이 됨(두 글자 미만으로는 안 뗌)", () => {
    expect(tokens("누수를 막았나 차를", "josa")).toEqual(["누수", "막았나", "차를"]);
    expect(tokens("누수를", "word")).toEqual(["누수를"]);
  });
  it("검색은 원문 인용과 함께 맞는 절을 먼저 주고, 인용 확인은 원문에 있는 것만 통과", () => {
    const ix = buildIndex([{ file: "a.md", text: md }]);
    const [h] = search(ix, "누수는 어떻게 막았어");
    expect(h).toMatchObject({ heading: "검증 › 왜 이렇게 했나", quote: "누수를 막으려고 과거만 썼습니다." });
    expect(verifyQuote(ix, "a.md", "누수를  막으려고\n과거만")).toBe(true); // 공백 차이는 허용
    expect(verifyQuote(ix, "a.md", "누수를 막으려고 미래도")).toBe(false);
    expect(verifyQuote(ix, "b.md", "누수를 막으려고")).toBe(false);
  });
  it("평가 질문의 정답 절이 지금 문서에 모두 있다(제목을 바꾸면 라벨도 고칠 것)", () => {
    const ids = docIndex(process.cwd()).sections.map((s) => s.id);
    const missing = DOC_CASES.flatMap((c) => c.gold).filter((g) => !ids.some((id) => id.startsWith(g)));
    expect(missing).toEqual([]);
  });
});
