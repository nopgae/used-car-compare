// 문서 검색 평가(모델 없이): 질문마다 상위 1·3개 절에 정답 절이 있나(hit@1, hit@3)를 낱말 나누기 방식별로 센다.
//   node eval/docs-eval.ts        (저장소 폴더에서)
import { docIndex } from "../lib/docs.ts";
import { search, type DocIndex, type Mode } from "../lib/docsearch.ts";
import { DOC_CASES } from "./docs-cases.ts";

export function docEval(ix: DocIndex) {
  const rows = DOC_CASES.map((c) => {
    const hits = search(ix, c.q, 3);
    const rank = hits.findIndex((h) => c.gold.some((g) => h.id.startsWith(g))) + 1; // 0 = 상위 3개에 없음
    return { q: c.q, rank, top: hits[0]?.id ?? "-" };
  });
  const at = (k: number) => rows.filter((r) => r.rank >= 1 && r.rank <= k).length;
  return { rows, hit1: at(1), hit3: at(3), n: rows.length };
}

if (import.meta.main) {
  // docs/EVAL.md에 붙이는 표: 질문마다 정답 절이 몇 위였나(✗ = 상위 3개 밖)
  const [w, j] = (["word", "josa"] as Mode[]).map((m) => docEval(docIndex(process.cwd(), m)));
  console.log(`| 낱말 나누기 | hit@1 | hit@3 |\n|---|---|---|\n| 띄어쓰기 그대로 | ${w.hit1}/${w.n} | ${w.hit3}/${w.n} |\n| 한글 조사 떼기(채택) | ${j.hit1}/${j.n} | ${j.hit3}/${j.n} |\n`);
  console.log("| # | 질문 | 정답 절(첫 번째) | 띄어쓰기 | 조사 떼기 | 조사 떼기 1위 절 |\n|---|---|---|---|---|---|");
  const short = (id: string) => id.replace(/ \(`?\/timing`?,.*\)$/, "").replace(/ \(면접에서 꼭 나올 부분\)$/, "");
  DOC_CASES.forEach((c, i) => console.log(`| ${i + 1} | ${c.q} | ${short(c.gold[0])}${c.gold.length > 1 ? ` 외 ${c.gold.length - 1}` : ""} | ${w.rows[i].rank || "✗"} | ${j.rows[i].rank || "✗"} | ${short(j.rows[i].top)} |`));
}
