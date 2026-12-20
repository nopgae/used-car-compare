// 고치기 전·뒤 평가 비교: 두 결과 폴더를 같은 채점(grade)으로 보고 질문별 결과·도구 호출 수를 나란히 놓는다(사용량 없음).
//   node eval/compare.ts data/agent-eval data/agent-eval-v2
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { grade, type EvalRecord } from "./grade.ts";

export const gradeDir = (d: string) => readdirSync(join(process.cwd(), d)).filter((f) => f.endsWith(".json")).sort()
  .map((f) => grade(JSON.parse(readFileSync(join(process.cwd(), d, f), "utf8")) as EvalRecord));

export const scoreLine = (gs: ReturnType<typeof gradeDir>) => {
  const keys = gs.flatMap((g) => g.keys);
  return `통과 ${gs.filter((g) => g.pass).length}/${gs.length} · 도구 ${gs.filter((g) => g.toolOk).length}/${gs.length} · 숫자 ${keys.filter((k) => k.ok).length}/${keys.length} · 도구 호출 ${gs.reduce((s, g) => s + g.tools.length, 0)}번`;
};

export function compareTable(before: ReturnType<typeof gradeDir>, after: ReturnType<typeof gradeDir>) {
  const rows = after.map((a) => {
    const b = before.find((x) => x.id === a.id)!;
    const res = (g: typeof a) => (g.pass ? "통과" : "실패");
    return `| ${a.id} | ${b.tools.length} → ${a.tools.length} | ${a.tools.join(" → ") || "-"} | ${res(b)} → ${res(a)} |`;
  });
  return ["| # | 도구 호출 수(전 → 뒤) | 다시 돌린 때 부른 도구 | 결과(전 → 뒤) |", "|---|---|---|---|", ...rows].join("\n");
}

if (import.meta.main) {
  const [bd = "data/agent-eval", ad = "data/agent-eval-v2"] = process.argv.slice(2);
  const [b, a] = [gradeDir(bd), gradeDir(ad)];
  console.log(compareTable(b, a));
  console.log(`\n전: ${scoreLine(b)}\n뒤: ${scoreLine(a)}`);
}
