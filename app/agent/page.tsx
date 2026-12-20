import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { grade, type EvalRecord } from "../../eval/grade";
import { summarize, type AgentRun } from "../../lib/agentlog";
import { Markdown } from "./Markdown";

export const metadata = { title: "에이전트 실행 기록 · 공공기관 중고차 공매 시세" };

// 빌드할 때 저장소의 기록을 읽어 그대로 보여 준다(공개 페이지에서 AI·API를 부르지 않음)
const readDir = <T,>(d: string) => {
  const dir = join(process.cwd(), d);
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as T);
};
const REPO = "https://github.com/nopgae/used-car-compare/blob/main";

export default function AgentPage() {
  const runs = readDir<AgentRun>("data/agent-runs");
  const gs = readDir<EvalRecord>("data/agent-eval").map(grade);
  const keys = gs.flatMap((g) => g.keys);
  return (
    <>
      <h1>에이전트 실행 기록</h1>
      <p>
        이 사이트의 데이터와 추정 로직을 <a href={`${REPO}/mcp/server.ts`}>MCP 서버</a>(기록할 때는 데이터 도구 4개)로 붙이고
        {" "}<a href={`${REPO}/skills/onbid-auction/SKILL.md`}>Skill</a>(부르는 순서·말하는 규칙)을 준 Claude에게 실제로 물어본 기록입니다.
        질문 → 도구 호출(인자) → 결과 요약 → 답 순서로 보여 줍니다. 이 페이지는 저장해 둔 기록을 다시 보여 줄 뿐, 지금 AI나 API를 부르지 않습니다.
      </p>
      {gs.length > 0 && (
        <p className="summary">
          작은 평가: 정답을 데이터로 정할 수 있는 질문 {gs.length}개를 한 번씩 물어 통과 {gs.filter((g) => g.pass).length}/{gs.length}
          (맞는 도구 {gs.filter((g) => g.toolOk).length}/{gs.length}, 핵심 숫자 {keys.filter((k) => k.ok).length}/{keys.length}).
          {" "}<a href={`${REPO}/docs/EVAL.md`}>표와 틀린 것 분석</a> · <a href={`${REPO}/docs/MCP.md`}>도구를 이렇게 나눈 이유</a> · <a href={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/docs-search/`}>문서 검색</a>
        </p>
      )}
      <ol className="toc">{runs.map((r, i) => <li key={i}><a href={`#run-${i + 1}`}>{r.question}</a></li>)}</ol>
      {runs.map((r, i) => (
        <article key={i} id={`run-${i + 1}`} className="run">
          <p className="badge">실제 실행 기록 · {r.ranAt} · {r.model}</p>
          <blockquote>{r.question}</blockquote>
          <h2>도구 호출 {r.steps.filter((s) => s.kind === "tool").length}번</h2>
          <ol className="steps">
            {r.steps.map((s, j) =>
              s.kind === "tool" ? (
                <li key={j} className={s.isError ? "error" : undefined}>
                  <code className="tool">{s.name}</code> <code>{JSON.stringify(s.input)}</code>
                  <p>→ {summarize(s)}</p>
                  <details><summary>결과 원문</summary><pre>{s.result}</pre></details>
                </li>
              ) : (
                <li key={j} className="thought">{s.text}</li>
              ),
            )}
          </ol>
          <h2>답</h2>
          <Markdown text={r.answer} />
          <p className="summary">실행 방법: {r.setup}. 도구 결과의 데이터는 그때 사이트 데이터 기준이라 지금 목록과 다를 수 있습니다.</p>
        </article>
      ))}
    </>
  );
}
