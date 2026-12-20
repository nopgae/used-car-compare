// 에이전트 답(마크다운)을 /agent에 보여 주려고 쓰는 아주 작은 변환기: 제목, 표, 글머리 목록(한 단계 들여쓰기), 문단만.
// shortcut: 링크·코드 블록·인용은 글자 그대로 나옴, 답에 그런 게 자주 나오면 라이브러리로 바꿀 것
export type MdBlock =
  | { t: "h"; level: number; text: string }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "list"; ordered: boolean; items: { text: string; sub: string[] }[] }
  | { t: "p"; text: string };

const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function parseMarkdown(md: string): MdBlock[] {
  const out: MdBlock[] = [];
  const lines = md.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; ) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) { out.push({ t: "h", level: h[1].length, text: h[2] }); i++; continue; }
    if (l.trim().startsWith("|")) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].trim().startsWith("|"); i++) if (!/^\s*\|?\s*:?-{2,}/.test(lines[i])) rows.push(cells(lines[i]));
      out.push({ t: "table", head: rows[0] ?? [], rows: rows.slice(1) });
      continue;
    }
    const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
    if (item.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: { text: string; sub: string[] }[] = [];
      for (let m; i < lines.length && (m = item.exec(lines[i])); i++) {
        if (m[1].length === 0 && /\d/.test(m[2]) !== ordered) break; // 번호 목록과 글머리 목록이 바뀌면 새 목록
        if (m[1].length > 0 && items.length) items.at(-1)!.sub.push(m[3]);
        else items.push({ text: m[3], sub: [] });
      }
      out.push({ t: "list", ordered, items });
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*\||\s*([-*]|\d+\.)\s)/.test(lines[i]); i++) para.push(lines[i].trim());
    out.push({ t: "p", text: para.join(" ") });
  }
  return out;
}

// 문단 안의 **굵게**만 나눈다(짝수 칸은 보통 글, 홀수 칸은 굵게)
export const boldParts = (s: string) => s.split("**");
