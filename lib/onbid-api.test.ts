import { describe, expect, it } from "vitest";
import { allPages, type Page } from "./onbid-api.ts";

const pages = (total: number, ...sizes: number[]) => async (p: number): Promise<Page> => ({ total, items: Array.from({ length: sizes[p - 1] ?? 0 }, (_, i) => ({ n: i })) });

describe("allPages", () => {
  it("총건수만큼 받을 때까지 쪽을 넘기고, 0건이면 한 번만 부른다", async () => {
    let got = 0;
    expect(await allPages(pages(1052, 500, 500, 52), (x) => { got += x.length; })).toEqual({ calls: 3, total: 1052 });
    expect(got).toBe(1052);
    expect(await allPages(pages(0), () => {})).toEqual({ calls: 1, total: 0 });
  });
  it("중간에 빈 쪽이 오거나 총건수가 없으면 덜 받은 목록으로 끝내지 않고 실패한다", async () => {
    await expect(allPages(pages(1052, 500, 0), () => {})).rejects.toThrow("총 1052건 중 500건만");
    await expect(allPages(pages(NaN, 500), () => {})).rejects.toThrow();
  });
});
