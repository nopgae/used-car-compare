// 검색에 넣는 공개 문서(저장소 안의 마크다운). 서버·빌드·테스트 쪽에서만 쓴다(파일 읽기).
// 온비드 공매 절차만 따로 설명한 문서는 저장소에 없다: 절차 설명은 METHODS·README 안에 있는 만큼만 찾힌다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildIndex, type Mode } from "./docsearch.ts";

export const DOC_FILES = ["README.md", "docs/METHODS.md", "docs/MCP.md", "docs/EVAL.md", "skills/onbid-auction/SKILL.md"];
export const readDocs = (root: string) => DOC_FILES.map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));
export const docIndex = (root: string, mode?: Mode) => buildIndex(readDocs(root), mode);
