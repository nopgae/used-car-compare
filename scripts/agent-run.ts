// claude -p로 MCP 서버(mcp/server.ts)와 Skill을 붙여 질문 하나를 실제로 돌리고, 공개해도 되는 기록만 남긴다.
//   node scripts/agent-run.ts data/agent-runs/01-commute.json "질문"
// Claude Code 로그인이 필요하고 실행마다 사용량이 든다. 개인 설정·플러그인·훅이 섞이지 않게 빈 임시 폴더에서,
// 사용자 설정 없이(--setting-sources project), 내장 도구 없이(--tools "") MCP 도구만 허용해 돌린다.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStream, type AgentRun } from "../lib/agentlog.ts";
import { kstNow } from "../lib/live.ts";

const server = fileURLToPath(new URL("../mcp/server.ts", import.meta.url));
const skill = readFileSync(new URL("../skills/onbid-auction/SKILL.md", import.meta.url), "utf8");

export function runAgent(question: string): AgentRun {
  const dir = mkdtempSync(join(tmpdir(), "agent-run-"));
  const cfg = join(dir, "mcp.json");
  writeFileSync(cfg, JSON.stringify({ mcpServers: { onbid: { command: "node", args: [server] } } }));
  const version = execFileSync("claude", ["--version"], { encoding: "utf8" }).trim().split(" ")[0];
  const r = spawnSync("claude", [
    "-p", question, "--mcp-config", cfg, "--strict-mcp-config", "--setting-sources", "project", "--tools", "",
    "--allowedTools", "mcp__onbid__*", "--disable-slash-commands", "--no-session-persistence",
    "--append-system-prompt", skill, "--output-format", "stream-json", "--verbose",
  ], { cwd: dir, encoding: "utf8", maxBuffer: 64 << 20, timeout: 600_000 });
  if (r.status !== 0) throw new Error(`claude -p 실패(${r.status}): ${(r.stderr || r.stdout).slice(-500)}`);
  const setup = `claude -p(Claude Code ${version}), MCP 서버 onbid-car-auction(mcp/server.ts)만 연결, 내장 도구 없음, skills/onbid-auction/SKILL.md를 시스템 프롬프트에 붙임`;
  return parseStream(r.stdout, question, kstNow(), setup);
}

if (import.meta.main) {
  const [out, question] = process.argv.slice(2);
  if (!out || !question) throw new Error('사용법: node scripts/agent-run.ts <out.json> "질문"');
  const run = runAgent(question);
  writeFileSync(out, JSON.stringify(run, null, 2) + "\n");
  console.log(`${out}: 도구 ${run.steps.filter((s) => s.kind === "tool").map((s) => s.name).join(" → ")} · ${run.model}`);
}
