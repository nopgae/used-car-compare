import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "vitest";
import { BID_COLS, type Bid, type BidsFile } from "./data.ts";
import { fakeBids } from "./mlops.fixture.ts";
import { current, DataCheckError, loadCurrent, promote, rollback, train, versions } from "./registry.ts";

const bids = fakeBids(), NOW = new Date("2026-12-25T00:00:00Z");
const file = (rows: Bid[]): BidsFile => ({ generatedAt: "2026-12-24T00:00:00Z", cols: BID_COLS, rows: rows.map((b) => BID_COLS.map((c) => (c === "special" ? Number(b[c]) : b[c]))) });
let dir = "";
const run = (rows: Bid[], record: () => string | null = () => null) => train({ file: file(rows), dir, now: NOW, code: { commit: "test", dirty: false }, record });
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "models-")); });

const older = bids.filter((b) => b.opened < "2026-11-20");
// 검증 창보다 앞선 거래의 절반만 가격이 세 배: 점검 범위 안이라 데이터 점검은 통과하지만 모델은 나빠진다
const poisoned = bids.map((b, i) => (b.opened < "2024-11-01" && i % 2 ? { ...b, price: b.price * 3 } : b));

it("데이터 점검에 걸리면 학습·기록·버전 저장을 하지 않는다", () => {
  let recorded = 0;
  expect(() => run([...bids, bids[0]], () => `${++recorded}`)).toThrow(DataCheckError);
  expect([recorded, versions(dir)]).toEqual([0, []]);
});

it("새 데이터로 만든 버전은 통과해 승격되고, 되돌리면 이전 계수가 나온다", () => {
  expect(run(older).card).toMatchObject({ version: "v1", gate: null });
  expect(current(dir)).toBeNull(); // train은 쓰는 버전을 바꾸지 않는다
  expect(() => loadCurrent(dir)).toThrow("승격된 모델이 없습니다");
  promote(dir, "v1", NOW);
  const v1 = loadCurrent(dir).model.groups;
  expect(run(bids).card).toMatchObject({ version: "v2", gate: { ok: true, against: "v1" } });
  promote(dir, "v2", NOW);
  expect(loadCurrent(dir).model.groups).not.toEqual(v1);
  rollback(dir, "v1", NOW);
  expect(loadCurrent(dir).model.groups).toEqual(v1);
  expect(current(dir)!.history.map((h) => `${h.action} ${h.version}`)).toEqual(["promote v1", "promote v2", "rollback v1"]);
});

it("나빠진 버전은 남기되 승격도, 되돌리기를 통한 우회도 막는다", () => {
  run(older); promote(dir, "v1", NOW);
  const { card } = run(poisoned);
  expect(card.gate).toMatchObject({ ok: false, against: "v1" });
  expect(card.gate!.reasons).toContainEqual(expect.stringContaining("전체 창 오차"));
  expect(() => promote(dir, "v2", NOW)).toThrow("승격 거절");
  expect(() => rollback(dir, "v2", NOW)).toThrow("쓴 적이 없어");
  expect(current(dir)!.version).toBe("v1");
});

it("비교 상대가 바뀐 판정으로는 승격하지 못한다", () => {
  run(older); promote(dir, "v1", NOW);
  run(bids.filter((b) => b.opened < "2026-12-10")); run(bids);
  promote(dir, "v2", NOW);
  expect(() => promote(dir, "v3", NOW)).toThrow("다시 비교");
});

it("같은 데이터로 다시 돌리면 같은 모델이고 새 버전이 생기지 않는다", () => {
  const a = run(bids).card, b = run(bids);
  expect(b).toMatchObject({ created: false, card: { version: "v1", modelSha256: a.modelSha256, data: { sha256: a.data.sha256 } } });
  expect(versions(dir)).toEqual(["v1"]);
});

it("기록(MLflow)이 실패하면 버전을 남기지 않고, 손댄 모델 파일은 읽지 않는다", () => {
  expect(() => run(bids, () => { throw new Error("mlflow"); })).toThrow("mlflow");
  expect(versions(dir)).toEqual([]);
  run(bids); promote(dir, "v1", NOW);
  const path = join(dir, "v1", "model.json");
  writeFileSync(path, readFileSync(path, "utf8").replace('"n":', '"n":1'));
  expect(() => loadCurrent(dir)).toThrow("지문과 다릅니다");
});
