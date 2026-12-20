// 평가 채점: data/agent-eval/*.json(eval/run.ts가 남긴 실제 실행 기록과 그때의 정답)을 읽어
// ① 맞는 도구를 불렀나 ② 정답 숫자가 답 글에 있나를 본다. 다시 돌려도 사용량이 들지 않는다: 저장소 폴더에서 node eval/grade.ts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentRun } from "../lib/agentlog.ts";
import type { Key } from "./cases.ts";

export type EvalRecord = { id: string; tool: string; expected: Key[]; expectError?: { words: string[] }; run: AgentRun };

// 답 글에서 숫자를 단위와 함께 뽑는다: 84.3%, 83.9~84.6%, 443만 원, 235만~835만, 1억 2,300만, 4,431,631원, 7대
export function numbersIn(text: string): { kind: "pct" | "won" | "count"; value: number }[] {
  const t = text.replace(/\*\*/g, "").replace(/(\d+)\s*억\s*(\d[\d,]*)\s*만/g, (_, a, b) => `${+a * 10000 + +b.replace(/,/g, "")}만`);
  const out: { kind: "pct" | "won" | "count"; value: number }[] = [];
  const num = (s: string) => +s.replace(/,/g, "");
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)(?:\s*[~∼\-–]\s*(\d[\d,]*(?:\.\d+)?))?\s*(억|만|%|원|대|건)/g)) {
    const unit = m[3];
    for (const s of [m[1], m[2]].filter(Boolean)) {
      const v = num(s);
      if (unit === "%") out.push({ kind: "pct", value: +(v / 100).toFixed(6) });
      else if (unit === "대" || unit === "건") out.push({ kind: "count", value: v });
      else out.push({ kind: "won", value: unit === "억" ? v * 1e8 : unit === "만" ? v * 1e4 : v });
    }
  }
  return out;
}

// 반올림해 말하는 것을 허용: 비율 ±0.5%p, 금액 ±1%, 대수는 정확히
export function found(k: Key, text: string) {
  return numbersIn(text).some((n) => n.kind === k.kind
    && (k.kind === "pct" ? Math.abs(n.value - k.value) <= 0.005 : k.kind === "won" ? Math.abs(n.value - k.value) <= Math.abs(k.value) * 0.01 : n.value === k.value));
}

export function grade(r: EvalRecord) {
  const tools = r.run.steps.flatMap((s) => (s.kind === "tool" ? [s.name] : []));
  const toolOk = tools.includes(r.tool);
  const keys = r.expected.map((k) => ({ ...k, ok: found(k, r.run.answer) }));
  const wordsOk = r.expectError ? r.expectError.words.some((w) => r.run.answer.includes(w)) : true;
  return { id: r.id, question: r.run.question, tool: r.tool, tools, toolOk, keys, wordsOk, pass: toolOk && wordsOk && keys.every((k) => k.ok) };
}

if (import.meta.main) {
  const dir = join(process.cwd(), process.argv[2] ?? "data/agent-eval"); // 저장소 폴더에서 실행(new URL로 쓰면 /agent 빌드가 이 경로를 묶으려 함)
  const recs = readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as EvalRecord);
  const gs = recs.map(grade);
  const fmt = (k: Key) => (k.kind === "pct" ? `${(k.value * 100).toFixed(1)}%` : k.kind === "won" ? `${Math.round(k.value).toLocaleString()}원` : `${k.value}`);
  console.log("| # | 질문 | 불러야 할 도구 | 부른 도구 | 정답 숫자 | 결과 |\n|---|---|---|---|---|---|");
  for (const g of gs) {
    const keys = g.keys.map((k) => `${k.label} ${fmt(k)} ${k.ok ? "✓" : "✗"}`).join("<br>") || (g.wordsOk ? "모델 없음 안내 ✓" : "모델 없음 안내 ✗");
    console.log(`| ${g.id} | ${g.question} | ${g.tool} | ${g.tools.join(" → ") || "-"} ${g.toolOk ? "✓" : "✗"} | ${keys} | ${g.pass ? "통과" : "실패"} |`);
  }
  const keyN = gs.flatMap((g) => g.keys);
  console.log(`\n통과 ${gs.filter((g) => g.pass).length}/${gs.length} · 도구 ${gs.filter((g) => g.toolOk).length}/${gs.length} · 숫자 ${keyN.filter((k) => k.ok).length}/${keyN.length}`);
  console.log(`모델 ${[...new Set(recs.map((r) => r.run.model))].join(", ")} · 실행 ${recs.map((r) => r.run.ranAt).sort()[0]} ~ ${recs.map((r) => r.run.ranAt).sort().at(-1)}`);
}
