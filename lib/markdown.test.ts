import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./markdown.ts";

describe("parseMarkdown", () => {
  it("제목·표·목록(들여쓴 하위 항목)·문단을 나눈다", () => {
    const md = "첫 **문단**\n이어짐\n\n## 사례\n| 날짜 | 가격 |\n|---|---|\n| 12/04 | 689만 원 |\n\n- **분포:** 넓음\n  - 하위\n- 둘째\n1. 하나";
    expect(parseMarkdown(md)).toEqual([
      { t: "p", text: "첫 **문단** 이어짐" },
      { t: "h", level: 2, text: "사례" },
      { t: "table", head: ["날짜", "가격"], rows: [["12/04", "689만 원"]] },
      { t: "list", ordered: false, items: [{ text: "**분포:** 넓음", sub: ["하위"] }, { text: "둘째", sub: [] }] },
      { t: "list", ordered: true, items: [{ text: "하나", sub: [] }] },
    ]);
  });
});
