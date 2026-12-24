import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "vitest";
import { BID_COLS, type Bid, type BidsFile } from "./data.ts";
import { fakeBids } from "./mlops.fixture.ts";
import { current, DataCheckError, loadCurrent, promote, rollback, siteModels, train, versions } from "./registry.ts";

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
  expect(run(older).card).toMatchObject({ version: "v1", gate: null, data: { rows: older.length, through: new Date(`${older.at(-1)!.opened.replace(" ", "T")}Z`).toISOString() } });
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
  const a = run(bids).card;
  promote(dir, "v1", NOW);
  const b = run(bids);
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

it("train이 지금 버전의 건수로 점검한다(행이 줄면 중단)", () => {
  run(bids); promote(dir, "v1", NOW);
  expect(() => run(bids.slice(1))).toThrow("낙찰 행 수");
});

it("쓰는 버전 표시(current.json)가 없는데 버전이 있으면 검사를 건너뛰지 않고 멈춘다", () => {
  run(older);
  expect(() => run(bids)).toThrow("승격 검사를 할 수 없습니다");
  expect(versions(dir)).toEqual(["v1"]);
});

it("도는 사이 같은 번호가 먼저 승격되면 덮어쓰지 않고 실패한다", () => {
  run(older); promote(dir, "v1", NOW);
  const race = () => { run(bids.filter((b) => b.opened < "2026-12-10")); promote(dir, "v2", NOW); return null; };
  let v2 = "";
  expect(() => run(bids, () => { race(); v2 = readFileSync(join(dir, "v2", "model.json"), "utf8"); return null; })).toThrow("그사이 만들어져");
  expect(readFileSync(join(dir, "v2", "model.json"), "utf8")).toBe(v2);
  expect(loadCurrent(dir).card.version).toBe("v2");
});

it("반쯤 쓰인 다른 버전이 있어도 train은 되고, 그 버전은 승격되지 않는다", () => {
  run(older); promote(dir, "v1", NOW);
  mkdirSync(join(dir, "v2"));
  writeFileSync(join(dir, "v2", "model.json"), "{}");
  writeFileSync(join(dir, "v2", "card.json"), '{"version": "v');
  expect(run(bids).card.version).toBe("v3");
  expect(() => promote(dir, "v2", NOW)).toThrow();
  cpSync(join(dir, "v1"), join(dir, "v4"), { recursive: true });
  expect(() => promote(dir, "v4", NOW)).toThrow("검사를 받지 않았습니다");
});

it("siteModels는 지금 쓰는 버전의 계열을 모두 그대로 준다", () => {
  run(bids); promote(dir, "v1", NOW);
  const { file: site } = siteModels(dir, "2026-12-25T00:00:00Z");
  expect(site).toEqual({ generatedAt: "2026-12-25T00:00:00Z", groups: loadCurrent(dir).model.groups });
  expect(site.groups).toHaveLength(3);
});
