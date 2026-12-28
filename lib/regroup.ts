// 저장된 행의 모델 계열을 지금 규칙(lib/onbid.ts modelGroup)으로 맞춘다. 수집은 최근 두 달만 다시 넣으므로 규칙을 고치면 옛 행은 이것으로만 바뀐다.
import type { Connection, RowDataPacket } from "mysql2/promise";
import { modelGroup } from "./onbid.ts";

// 마감 전에 남긴 예측은 그때 쓴 계열과 함께 둔다: 규칙이 바뀌어도 채점 기록의 값과 계열은 그대로여야 한다.
// 되살린 옛 덤프에는 이 칸이 없다. 계열을 고치기 전에 불러야 한다.
export async function keepPredictedGroup(db: Connection) {
  const [has] = await db.query<RowDataPacket[]>("SHOW COLUMNS FROM listings LIKE 'predicted_group'");
  if (!has.length) await db.query("ALTER TABLE listings ADD COLUMN predicted_group VARCHAR(50) NULL AFTER predicted_at");
  // 칸이 있어도 빈 것은 채운다: 코드를 되돌린 동안 이 칸을 모르는 옛 코드가 남긴 예측, 칸만 만들고 멈춘 DB
  await db.query("UPDATE listings SET predicted_group = model_group WHERE predicted_won IS NOT NULL AND predicted_group IS NULL");
}

export type Change = { table: string; from: string | null; to: string | null; rows: number };
export async function regroup(db: Connection): Promise<Change[]> {
  await keepPredictedGroup(db);
  const changes: Change[] = [];
  for (const table of ["bids", "listings"]) {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT model, name, fuel, model_group g, COUNT(*) n FROM ${table} GROUP BY model, name, fuel, model_group`);
    for (const r of rows) {
      const to = modelGroup(r.model, r.name, r.fuel);
      if (to === r.g) continue;
      await db.query(`UPDATE ${table} SET model_group = ? WHERE model <=> ? AND name <=> ? AND fuel <=> ? AND model_group <=> ?`, [to, r.model, r.name, r.fuel, r.g]);
      const same = changes.find((c) => c.table === table && c.from === r.g && c.to === to);
      if (same) same.rows += Number(r.n); else changes.push({ table, from: r.g, to, rows: Number(r.n) });
    }
  }
  return changes.sort((a, b) => b.rows - a.rows);
}
