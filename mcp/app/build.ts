// MCP Apps 화면을 파일 하나(mcp/app/view.html)로 묶는다: npm run mcp:app
// 결과를 저장소에 같이 둔다. MCP 서버는 clone만으로 돌아야 해서(docs/MCP.md 5번) 쓰는 쪽이 묶지 않게 한다.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export async function buildView(): Promise<string> {
  const b = await rolldown({ input: at("./main.tsx"), platform: "browser", transform: { define: { "process.env.NODE_ENV": '"production"' } }, logLevel: "silent" });
  const { output } = await b.generate({ format: "iife", minify: true, codeSplitting: false });
  const css = [at("../../app/globals.css"), at("./view.css")].map((p) => readFileSync(p, "utf8")).join("\n");
  // 코드 안의 글자 '</script'가 태그를 닫지 않게 한다
  const js = output[0].code.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
  return `<!DOCTYPE html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>온비드 차량 공매</title>\n<style>\n${css}</style>\n</head>\n<body>\n<div id="root"></div>\n<script>${js}</script>\n</body>\n</html>\n`;
}
if (import.meta.main) {
  const html = await buildView();
  writeFileSync(at("./view.html"), html);
  console.log(`mcp/app/view.html ${(html.length / 1024).toFixed(0)}KB`);
}
