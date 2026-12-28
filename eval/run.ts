// 에이전트 평가 실행: 질문마다 ① 맞는 도구를 같은 데이터로 직접 불러 정답 숫자를 뽑고 ② claude -p로 실제로 한 번 물어
// data/agent-eval/<id>.json에 둘 다 남긴다. 이미 파일이 있는 질문은 건너뛴다(질문당 1회, 사용량이 듦). 채점은 eval/grade.ts.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer, loadData } from "../mcp/server.ts";
import { runAgent } from "../scripts/agent-run.ts";
import { CASES } from "./cases.ts";
import type { EvalRecord } from "./grade.ts";

// 결과 폴더(기본 data/agent-eval). 고친 뒤 다시 잴 때는 옛 기록을 덮지 않게 새 폴더를 준다: node eval/run.ts data/agent-eval-v2
const dir = new URL(`../${process.argv[2] ?? "data/agent-eval"}/`, import.meta.url);
mkdirSync(dir, { recursive: true });
const [a, b] = InMemoryTransport.createLinkedPair();
const data = loadData();
await createServer(() => data).connect(a);
const client = new Client({ name: "eval", version: "0" });
await client.connect(b);

// 둘째 인자로 문항을 나눠 여러 개를 동시에 돌릴 수 있다: node eval/run.ts data/agent-eval-v3 q01,q02
const only = process.argv[3]?.split(",");
for (const c of CASES.filter((c) => !only || only.includes(c.id))) {
  const out = new URL(`${c.id}.json`, dir);
  if (existsSync(out)) continue;
  const r = (await client.callTool({ name: c.tool, arguments: c.call })) as { content: { text: string }[]; isError?: boolean };
  if (!!r.isError !== !!c.expectError) throw new Error(`${c.id}: 정답 호출 결과가 예상과 다름: ${r.content[0].text.slice(0, 200)}`);
  const expected = c.keys ? c.keys(JSON.parse(r.content[0].text)).map(([label, kind, value]) => ({ label, kind, value })) : [];
  if (expected.some((k) => typeof k.value !== "number")) throw new Error(`${c.id}: 정답 숫자를 뽑지 못함`);
  const run = runAgent(c.question);
  const rec: EvalRecord = { id: c.id, tool: c.tool, expected, ...(c.expectError && { expectError: c.expectError }), run };
  writeFileSync(out, JSON.stringify(rec, null, 2) + "\n");
  console.log(`${c.id}: ${run.steps.filter((s) => s.kind === "tool").map((s) => s.name).join(" → ") || "도구 없음"}`);
}
await client.close();
