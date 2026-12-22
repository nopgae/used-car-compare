// 온비드 목록 API 호출(scripts/ingest.ts·snapshot.ts가 같이 씀): 한 쪽 받기(재시도 포함)와 모든 쪽 받기.
import type { OnbidItem } from "./onbid.ts";
import { withRetry } from "./retry.ts";

export type Page = { total: number; items: OnbidItem[] };

export const fetchPage = (label: string, api: string, params: Record<string, string>) => withRetry(label, async (): Promise<Page> => {
  const res = await fetch(`${api}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(60_000) }); // 응답이 멈춘 연결을 붙잡고 있지 않게
  const body = await res.json();
  if (body?.header?.resultCode !== "00") throw new Error(JSON.stringify(body?.result ?? body?.header));
  const item = body.body.items?.item ?? [];
  return { total: Number(body.body.totalCount), items: Array.isArray(item) ? item : [item] };
});

// 1쪽부터 총건수만큼 받을 때까지 부른다. 총건수보다 적게 오면 오류: 덜 받은 목록을 전부인 줄 알고 저장하지 않게 한다.
export async function allPages(get: (page: number) => Promise<Page>, each: (items: OnbidItem[]) => void | Promise<void>): Promise<{ calls: number; total: number }> {
  let calls = 0, seen = 0, total: number;
  do {
    const r = await get(++calls);
    total = r.total;
    seen += r.items.length;
    await each(r.items);
    if (!r.items.length) break;
  } while (seen < total);
  if (!(seen >= total)) throw new Error(`총 ${total}건 중 ${seen}건만 받음(${calls}쪽까지)`);
  return { calls, total };
}
