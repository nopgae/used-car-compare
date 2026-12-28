// iframe 안에서 도는 시작점: 호스트와 연결하고(ui/initialize) 도구 결과를 받아 화면을 그린다.
import { applyDocumentTheme, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Screen, type Host } from "./View";

const textOf = (r: CallToolResult) => r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
// structuredContent를 넘기지 않는 호스트면 같은 내용의 글(JSON)에서 읽는다
function dataOf(r: CallToolResult): unknown {
  if (r.isError) throw new Error(textOf(r));
  return r.structuredContent ?? JSON.parse(textOf(r));
}
const theme = (c?: McpUiHostContext) => { if (c?.theme) applyDocumentTheme(c.theme); };

function Root() {
  const [args, setArgs] = useState<Record<string, unknown>>({}), [got, setGot] = useState<{ n: number; data?: unknown; error?: string }>({ n: 0 });
  const { app, error } = useApp({
    appInfo: { name: "onbid-car-auction-view", version: "1.0.0" }, capabilities: {},
    onAppCreated: (a) => {
      a.ontoolinput = (p) => setArgs(p.arguments ?? {});
      a.ontoolresult = (r) => setGot(({ n }) => { try { return { n: n + 1, data: dataOf(r) }; } catch (e) { return { n: n + 1, error: (e as Error).message }; } });
      a.ontoolcancelled = () => setGot(({ n }) => ({ n: n + 1, error: "도구 실행이 취소됐습니다." }));
      a.onhostcontextchanged = theme;
      a.onteardown = async () => ({});
    },
  });
  const host = useMemo<Host>(() => {
    const can = app?.getHostCapabilities();
    theme(app?.getHostContext());
    return {
      call: app && can?.serverTools ? async (name, a) => dataOf(await app.callServerTool({ name, arguments: a })) : undefined,
      open: app && can?.openLinks ? (url) => { void app.openLink({ url }); } : undefined,
    };
  }, [app]);
  if (error) return <main><p role="alert">화면을 열지 못했습니다: {error.message}</p></main>;
  if (got.error) return <main><p role="alert">{got.error}</p></main>;
  if (!app || !got.n) return <main><p role="status">공매 데이터를 불러오는 중…</p></main>;
  return <Screen key={got.n} data={got.data} args={args} host={host} />;
}
createRoot(document.getElementById("root")!).render(<Root />);
