"use client";
import { useEffect, useState } from "react";
import { search, type DocIndex } from "../../lib/docsearch";

const REPO = "https://github.com/nopgae/used-car-compare/blob/main";
const EXAMPLES = ["데이터 누수는 어떻게 막았나요", "안 팔린 물건은 어떻게 셌어?", "군집이 약한데 왜 보여 줘?", "MCP 도구를 왜 나눴어?", "에이전트 평가 한계"];

export function DocsSearch() {
  const [ix, setIx] = useState<DocIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    fetch(`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/docs-index.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setIx, (e: Error) => setError(e.message));
  }, []);
  if (error) return <p>색인을 불러오지 못했습니다: {error}</p>;
  if (!ix) return <p className="summary">색인을 불러오는 중…</p>;
  const hits = q.trim().length >= 2 ? search(ix, q, 5) : [];
  return (
    <>
      <form className="filters docs-q" onSubmit={(e) => e.preventDefault()}>
        <label>찾을 내용<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="예: 데이터 누수는 어떻게 막았나요" /></label>
      </form>
      <p className="summary">
        예시: {EXAMPLES.map((x, i) => <span key={x}>{i > 0 && " · "}<button type="button" className="linklike" onClick={() => setQ(x)}>{x}</button></span>)}
        {" "}(문서 {ix.n}절)
      </p>
      {q.trim().length >= 2 && hits.length === 0 && <p>맞는 절이 없습니다. 다른 낱말(검증, 오차, 회차, 군집, 한계 …)로 찾아 보세요.</p>}
      <ol className="hits">
        {hits.map((h) => (
          <li key={h.id}>
            <p className="hit-head"><strong>{h.heading}</strong> <a href={`${REPO}/${h.file}`}>{h.file}</a> <small>점수 {h.score}</small></p>
            <blockquote>{h.quote}</blockquote>
            <details><summary>절 전체</summary><pre>{ix.sections.find((s) => s.id === h.id)!.text}</pre></details>
          </li>
        ))}
      </ol>
    </>
  );
}
