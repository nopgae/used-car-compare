import { expect, test } from "vitest";
import { withRetry } from "./retry.ts";

// 실제 API 대신 가짜 작업과 가짜 sleep으로 확인한다
const fake = (failures: number) => {
  let calls = 0;
  return { work: async () => { if (++calls <= failures) throw new Error("fetch failed"); return "ok"; }, calls: () => calls };
};

test("withRetry waits 5s then 20s and returns once a call succeeds", async () => {
  const f = fake(2), slept: number[] = [];
  expect(await withRetry("p1", f.work, undefined, async (ms) => { slept.push(ms); })).toBe("ok");
  expect([f.calls(), slept]).toEqual([3, [5_000, 20_000]]);
});

test("withRetry gives up after the last wait with the label and the error", async () => {
  const f = fake(Infinity), slept: number[] = [];
  await expect(withRetry("20261001~20261031 p1", f.work, undefined, async (ms) => { slept.push(ms); }))
    .rejects.toThrow("20261001~20261031 p1 실패(4번 시도): fetch failed");
  expect([f.calls(), slept]).toEqual([4, [5_000, 20_000, 60_000]]);
});

test("withRetry shows the cause fetch hides behind 'fetch failed'", async () => {
  const work = async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("Connect Timeout Error"), { code: "UND_ERR_CONNECT_TIMEOUT" }) }); };
  await expect(withRetry("p1", work, [], async () => {}))
    .rejects.toThrow("p1 실패(1번 시도): fetch failed (UND_ERR_CONNECT_TIMEOUT: Connect Timeout Error)");
});
