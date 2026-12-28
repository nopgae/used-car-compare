import type { Connection } from "mysql2/promise";
import { expect, test } from "vitest";
import { regroup } from "./regroup";

test("계열을 고치기 전에 빈 predicted_group을 채운다(칸이 이미 있어도)", async () => {
  for (const has of [[], [{}]]) {
    const ran: string[] = [];
    const db = { query: async (sql: string) => { ran.push(sql); return [sql.startsWith("SHOW") ? has : sql.includes("FROM bids") ? [{ model: "레이", name: "기아 전기차 레이", fuel: null, g: "레이", n: 3 }] : []]; } } as unknown as Connection;
    expect(await regroup(db)).toEqual([{ table: "bids", from: "레이", to: "레이 전기", rows: 3 }]);
    expect(ran.some((s) => s.startsWith("ALTER"))).toBe(!has.length);
    const fill = ran.findIndex((s) => s.includes("SET predicted_group = model_group") && s.includes("predicted_group IS NULL"));
    expect(fill).toBeGreaterThan(-1);
    expect(fill).toBeLessThan(ran.findIndex((s) => s.includes("SET model_group")));
  }
});
