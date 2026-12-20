import { DocsSearch } from "./DocsSearch";

export const metadata = { title: "문서 검색 · 공공기관 중고차 공매 시세" };

export default function DocsSearchPage() {
  return (
    <>
      <h1>문서 검색</h1>
      <p>
        이 프로젝트의 방법·검증·한계·설계 이유를 저장소 문서(README, METHODS, MCP, EVAL, Skill)에서 찾아 근거 문장을 원문 그대로 보여 줍니다.
        검색은 절 단위 BM25(한글 조사 떼기)이고, 색인은 빌드 때 만든 JSON을 브라우저가 받아 계산합니다. AI 모델이나 외부 API를 부르지 않습니다.
        에이전트는 같은 검색을 MCP 도구 <code>search_docs</code>로 쓰고, 답에 옮길 인용은 <code>verify_quote</code>로 원문에 있는지 확인합니다.
      </p>
      <DocsSearch />
    </>
  );
}
