// export 스크립트를 DB만 가짜로 바꿔 끝까지 돌린다: 사이트로 나가는 계수가 승격된 버전과 같은지 본다.
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { MODELS_DIR } from "../lib/registry.ts";

const written = vi.hoisted(() => new Map<string, string>());
vi.mock("node:fs/promises", () => ({ mkdir: async () => {}, writeFile: async (path: string, text: string) => { written.set(path, text); } }));
vi.mock("mysql2/promise", () => ({ default: { createConnection: async () => ({ query: async (sql: string) => [sql.includes("information_schema") ? [{ n: 0 }] : []], end: async () => {} }) } }));

it("models.json = 승격된 버전의 계수 전부", async () => {
  vi.stubEnv("DATABASE_URL", "mysql://app:x@127.0.0.1/none");
  vi.spyOn(console, "log").mockImplementation(() => {});
  await import("./export.ts");
  const { version } = JSON.parse(readFileSync(`${MODELS_DIR}/current.json`, "utf8"));
  const card = JSON.parse(readFileSync(`${MODELS_DIR}/${version}/card.json`, "utf8")), model = JSON.parse(readFileSync(`${MODELS_DIR}/${version}/model.json`, "utf8"));
  const site = JSON.parse(written.get("public/data/models.json")!);
  expect(site.groups).toHaveLength(card.groups);
  expect(site.groups).toEqual(model.groups.map((g: object) => ({ ...g, years: [] }))); // 가짜 DB에는 낙찰이 없다
  expect([...written.keys()].sort()).toEqual(["bids", "live", "models", "similar"].map((n) => `public/data/${n}.json`));
});
