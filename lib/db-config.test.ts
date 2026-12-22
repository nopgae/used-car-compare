import { expect, test } from "vitest";
import { dbConfig } from "./db-config.ts";

test("서버 공개키 받기는 같은 컴퓨터의 DB에만 허용", () => {
  expect(dbConfig("mysql://app:x@127.0.0.1:3307/usedcar").allowPublicKeyRetrieval).toBe(true);
  expect(dbConfig("mysql://app:x@db.example.com/usedcar").allowPublicKeyRetrieval).toBe(false);
  expect(dbConfig("mysql://app:x@127.0.0.1.example.com/usedcar").allowPublicKeyRetrieval).toBe(false);
});
