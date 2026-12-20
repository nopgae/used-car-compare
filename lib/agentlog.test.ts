import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { parseStream, summarize, type AgentRun } from "./agentlog.ts";

const line = (o: unknown) => JSON.stringify(o);
const stream = [
  line({ type: "system", subtype: "init", model: "m1", session_id: "s", cwd: "/tmp/x" }),
  line({ type: "assistant", message: { content: [{ type: "tool_use", id: "t0", name: "ToolSearch", input: {} }] } }),
  line({ type: "assistant", message: { content: [{ type: "text", text: "찾아볼게요" }, { type: "tool_use", id: "t1", name: "mcp__onbid__sale_timing", input: { property: "불용품" } }] } }),
  line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "{\"items\":1}" }] }] } }),
  line({ type: "assistant", message: { content: [{ type: "text", text: "답입니다" }] } }),
  line({ type: "result", subtype: "success", result: "답입니다", total_cost_usd: 1, usage: {}, session_id: "s" }),
].join("\n");

describe("parseStream", () => {
  it("도구 호출·결과·중간 글만 남기고 ToolSearch·마지막 답 중복·세션·비용은 뺀다", () => {
    const r = parseStream(stream, "질문", "2026-12-21 02:00", "설정");
    expect(r).toEqual({
      question: "질문", ranAt: "2026-12-21 02:00", model: "m1", setup: "설정", answer: "답입니다",
      steps: [{ kind: "text", text: "찾아볼게요" }, { kind: "tool", name: "sale_timing", input: { property: "불용품" }, result: "{\"items\":1}", isError: false }],
    });
  });
  it("답에 로컬 경로가 섞이면 멈춘다", () => {
    expect(() => parseStream(stream.replace(/답입니다/g, "/Users/me/x"), "q", "t", "s")).toThrow();
  });
});

it("summarize: 저장된 실행 기록의 도구 결과를 모두 한 줄로 줄인다", () => {
  const dir = new URL("../data/agent-runs/", import.meta.url);
  const steps = readdirSync(dir).flatMap((f) => (JSON.parse(readFileSync(new URL(f, dir), "utf8")) as AgentRun).steps);
  const lines = steps.flatMap((s) => (s.kind === "tool" ? [summarize(s)] : []));
  expect(lines.length).toBeGreaterThan(0);
  for (const l of lines) expect(l).toMatch(/찾음|예상|1회차|묶음|없습니다/);
});
