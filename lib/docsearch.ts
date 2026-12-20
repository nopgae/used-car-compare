// 저장소 문서 검색: 마크다운을 절 단위로 나눠 BM25로 찾는다. 모델·임베딩·외부 API 없음, 브라우저에서도 그대로 돈다.
// 색인은 빌드 때 app/docs-index.json/route.ts가 만들고(/docs-search가 받아 씀), MCP 서버는 같은 함수로 메모리에 만든다.

export type Section = { id: string; file: string; heading: string; text: string };
export type IndexedSection = Section & { len: number; tf: Record<string, number> };
export type DocIndex = { mode: Mode; n: number; avgdl: number; df: Record<string, number>; sections: IndexedSection[] };
export type Hit = { id: string; file: string; heading: string; score: number; quote: string };

// 절 나누기: #~#### 제목과, 한 줄 전체가 굵은 글씨인 소제목(**왜 그렇게 했나**)에서 자른다. 코드 블록 안의 # 줄은 제목이 아니다.
export function splitSections(file: string, md: string): Section[] {
  const out: Section[] = [];
  const path: string[] = []; // 제목 단계별 이름
  let sub = "", buf: string[] = [], fence = false;
  const flush = () => {
    const text = buf.join("\n").trim();
    const body = buf.slice(1).join("\n").replace(/^-{3,}\s*$/gm, "").trim(); // 제목 줄만 있는 절(바로 소제목이 이어짐)은 뺀다
    const hp = path.filter(Boolean); // 문서 제목(#)은 하위 제목이 있으면 빼서 짧게
    const heading = [...(hp.length > 1 ? hp.slice(1) : hp), sub].filter(Boolean).join(" › ");
    if (body && heading) out.push({ id: `${file}#${heading}`, file, heading, text });
    buf = [];
  };
  for (const line of md.replace(/^---\n[\s\S]*?\n---\n/, "").split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = fence ? null : /^(#{1,4})\s+(.+)$/.exec(line);
    const b = fence ? null : /^\*\*([^*]+)\*\*\s*$/.exec(line);
    if (h) {
      flush();
      path.length = h[1].length - 1;
      path[h[1].length - 1] = h[2].trim();
      sub = "";
    } else if (b) {
      flush();
      sub = b[1].trim();
    }
    buf.push(line);
  }
  flush();
  return out;
}

// 낱말 나누기. "word"는 띄어쓰기 단위 그대로, "josa"는 한글 낱말 끝의 조사를 떼어 '낙찰가를'과 '낙찰가'가 같은 낱말이 되게 한다.
export type Mode = "word" | "josa";
const JOSA = ["에서는", "으로는", "에서", "으로", "에게", "까지", "부터", "보다", "처럼", "마다", "이나", "이란", "라는", "은", "는", "이", "가", "을", "를", "의", "에", "로", "와", "과", "도", "만"];
export function tokens(text: string, mode: Mode): string[] {
  const ws = text.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}]+(?:\.\d+)?/gu) ?? [];
  if (mode === "word") return ws;
  return ws.map((w) => {
    if (!/[가-힣]$/.test(w)) return w;
    const j = JOSA.find((s) => w.endsWith(s) && w.length - s.length >= 2);
    return j ? w.slice(0, -j.length) : w;
  });
}

export function buildIndex(files: { file: string; text: string }[], mode: Mode = "josa"): DocIndex {
  const sections = files.flatMap((f) => splitSections(f.file, f.text)).map((s) => {
    const ts = tokens(`${s.heading}\n${s.text}`, mode);
    const tf: Record<string, number> = {};
    for (const t of ts) tf[t] = (tf[t] ?? 0) + 1;
    return { ...s, len: ts.length, tf };
  });
  const df: Record<string, number> = {};
  for (const s of sections) for (const t of Object.keys(s.tf)) df[t] = (df[t] ?? 0) + 1;
  return { mode, n: sections.length, avgdl: sections.reduce((a, s) => a + s.len, 0) / sections.length, df, sections };
}

// BM25(k1=1.2, b=0.75): 드문 낱말이 많이 나오고 짧은 절일수록 점수가 높다
export function search(ix: DocIndex, query: string, k = 3): Hit[] {
  const q = [...new Set(tokens(query, ix.mode))].filter((t) => ix.df[t]);
  const idf = (t: string) => Math.log(1 + (ix.n - ix.df[t] + 0.5) / (ix.df[t] + 0.5));
  return ix.sections
    .map((s) => ({ s, score: q.reduce((sum, t) => {
      const f = s.tf[t] ?? 0;
      return sum + (f ? (idf(t) * f * 2.2) / (f + 1.2 * (1 - 0.75 + (0.75 * s.len) / ix.avgdl)) : 0);
    }, 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map(({ s, score }) => ({ id: s.id, file: s.file, heading: s.heading, score: +score.toFixed(3), quote: bestQuote(ix, s, q) }));
}

// 근거 인용: 질문 낱말이 가장 많이 든 줄(제목 줄 빼고). 줄이 길면 가장 많이 든 문장부터 이어지는 문장들을 160자 안쪽으로 자른다.
// 원문을 잘라 낼 뿐 고치지 않으므로 항상 원문의 부분 문자열이다(아래 verifyQuote로 한 번 더 확인).
function bestQuote(ix: DocIndex, s: Section, q: string[]): string {
  const hits = (p: string) => new Set(tokens(p, ix.mode).filter((t) => q.includes(t))).size;
  const lines = s.text.split("\n").slice(1).map((l) => l.trim()).filter((l) => l.length > 5 && !/^(```|-{3,}$|\|[-:| ]+\|$)/.test(l));
  const line = lines.reduce((best, l) => (hits(l) > hits(best) ? l : best), lines[0] ?? s.text.trim());
  let quote = line;
  if (line.length > 200) {
    const ends = [...line.matchAll(/(?:[다요]\.|\?)(?=\s)/g)].map((m) => m.index! + m[0].length).concat(line.length);
    const spans = ends.map((e, i) => [i ? ends[i - 1] : 0, e]);
    const i = spans.reduce((best, sp, k) => (hits(line.slice(sp[0], sp[1])) > hits(line.slice(spans[best][0], spans[best][1])) ? k : best), 0);
    let j = i;
    while (j + 1 < spans.length && spans[j + 1][1] - spans[i][0] <= 160) j++;
    quote = line.slice(spans[i][0], spans[j][1]).trim();
  }
  if (!verifyQuote(ix, s.file, quote)) throw new Error(`인용이 원문에 없음: ${quote}`);
  return quote;
}

// 인용이 그 파일 원문의 부분 문자열인지 확인한다(공백·줄바꿈 차이만 허용). 에이전트가 답에 쓸 인용도 이것으로 검사한다.
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
export function verifyQuote(ix: DocIndex, file: string, quote: string): boolean {
  const q = squash(quote);
  return q.length >= 5 && ix.sections.some((s) => s.file === file && squash(s.text).includes(q));
}
