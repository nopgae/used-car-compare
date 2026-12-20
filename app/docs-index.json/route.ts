import { docIndex } from "../../lib/docs";

// 빌드 때 저장소 문서를 절 단위 BM25 색인으로 만들어 정적 파일(docs-index.json)로 내보낸다. /docs-search가 받아 브라우저에서 검색한다.
export const dynamic = "force-static";
export const GET = () => Response.json(docIndex(process.cwd()));
