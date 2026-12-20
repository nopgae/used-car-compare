// claude -p --output-format stream-json 기록을 공개해도 되는 모양으로 줄인다(/agent 화면과 docs/EVAL.md가 씀).
// 필요한 칸만 골라 담는다: 세션 ID·작업 경로·사용량·비용·소요 시간 등은 처음부터 옮기지 않는다.

export type AgentStep =
  | { kind: "tool"; name: string; input: unknown; result: string; isError: boolean }
  | { kind: "text"; text: string };
export type AgentRun = { question: string; ranAt: string; model: string; setup: string; steps: AgentStep[]; answer: string };

type Block = { type: string; id?: string; name?: string; input?: unknown; text?: string; tool_use_id?: string; content?: unknown; is_error?: boolean };
type Event = { type: string; subtype?: string; model?: string; result?: string; message?: { content?: Block[] | string } };

const MCP_PREFIX = /^mcp__.+?__/; // mcp__onbid__estimate_price → estimate_price
const text = (c: unknown) => (Array.isArray(c) ? c.map((x: { text?: string }) => x.text ?? "").join("") : String(c ?? ""));

export function parseStream(jsonl: string, question: string, ranAt: string, setup: string): AgentRun {
  const events = jsonl.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Event);
  const model = events.find((e) => e.type === "system" && e.subtype === "init")?.model ?? "unknown";
  const steps: AgentStep[] = [];
  const byId = new Map<string, Extract<AgentStep, { kind: "tool" }>>();
  for (const e of events) {
    const content = Array.isArray(e.message?.content) ? e.message!.content : [];
    if (e.type === "assistant") {
      for (const b of content) {
        // ToolSearch는 Claude Code가 MCP 도구 설명을 불러오는 내부 단계라 뺀다
        if (b.type === "tool_use" && b.name !== "ToolSearch") {
          const s = { kind: "tool" as const, name: b.name!.replace(MCP_PREFIX, ""), input: b.input, result: "", isError: false };
          byId.set(b.id!, s);
          steps.push(s);
        }
        if (b.type === "text" && b.text?.trim()) steps.push({ kind: "text", text: b.text });
      }
    }
    if (e.type === "user") {
      for (const b of content) {
        const s = b.type === "tool_result" ? byId.get(b.tool_use_id!) : undefined;
        if (s) Object.assign(s, { result: text(b.content), isError: !!b.is_error });
      }
    }
  }
  const answer = events.find((e) => e.type === "result")?.result ?? "";
  // 마지막 text 단계는 answer와 같으므로 한 번만 둔다
  const last = steps.at(-1);
  if (last?.kind === "text" && last.text.trim() === answer.trim()) steps.pop();
  const run: AgentRun = { question, ranAt, model, setup, steps, answer };
  assertPublic(run);
  return run;
}

// 공개 저장소에 올리기 전 마지막 확인: 로컬 경로나 세션 ID 모양이 섞였으면 멈춘다
export function assertPublic(run: AgentRun) {
  const s = JSON.stringify(run);
  const bad = [/\/Users\//, /\/home\//, /session_id/, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/].find((r) => r.test(s));
  if (bad) throw new Error(`공개하면 안 되는 값이 기록에 있습니다: ${bad}`);
}

// 도구 결과(JSON 글)를 한 줄로: /agent 화면이 단계마다 보여 준다. 원문은 화면에서 펼쳐 볼 수 있다.
const man = (v: number | null | undefined) => (v == null ? "-" : `${Math.round(v / 1e4).toLocaleString("ko-KR")}만원`);
const pc = (v: number) => `${(v * 100).toFixed(1)}%`;
export function summarize(s: Extract<AgentStep, { kind: "tool" }>): string {
  if (s.isError || !s.result.trim().startsWith("{")) return s.result.split("\n")[0].slice(0, 200);
  const r = JSON.parse(s.result);
  switch (s.name) {
    case "search_auctions":
      return `${r.matched}대 찾음: ${r.cars.slice(0, 3).map((c: { name: string; group: string | null; year: number; minBid: number | null }) => `${c.year ?? "?"}년식 ${c.group ?? c.name.slice(0, 20)} 최저 ${man(c.minBid)}`).join(" · ")}${r.matched > 3 ? " …" : ""}`;
    case "estimate_price":
      return `예상 ${man(r.estimate.price)}(80% ${man(r.estimate.low80)}~${man(r.estimate.high80)}), 학습 ${r.trainedOn}건, 검증 오차 중앙값 ${pc(r.validation.medianAbsPctError)}`;
    case "sale_timing": {
      const at = (n: number) => r.cumulativeSold.find((c: { round: number }) => c.round === n);
      return `${r.property} ${r.items.toLocaleString()}건: 1회차 ${pc(at(1).share)}(95% ${pc(at(1).ci95[0])}~${pc(at(1).ci95[1])}), 3회차까지 ${pc(at(3).share)}`;
    }
    case "similar_cars": {
      const ps = r.recentSales.rows.map((x: { price: number }) => x.price);
      return `묶음 ${r.cluster.id}번(첫 회차 낙찰 ${pc(r.cluster.soldAtFirstRoundRate)}), 최근 사례 ${ps.length}건${ps.length ? ` ${man(Math.min(...ps))}~${man(Math.max(...ps))}` : ""}`;
    }
    default:
      return s.result.slice(0, 200);
  }
}
