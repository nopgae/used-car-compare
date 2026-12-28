// 저장된 모델 계열을 지금 규칙으로 맞춘다: npm run regroup. 여러 번 돌려도 결과가 같다(다른 행만 고침).
import mysql from "mysql2/promise";
import { dbConfig } from "../lib/db-config.ts";
import { regroup } from "../lib/regroup.ts";

const db = await mysql.createConnection(dbConfig());
try {
  const changes = await regroup(db);
  for (const c of changes) console.log(`${c.table} ${c.from} → ${c.to}: ${c.rows}행`);
  console.log(changes.length ? `${changes.reduce((s, c) => s + c.rows, 0)}행을 고침` : "고칠 것 없음");
} finally { await db.end(); }
