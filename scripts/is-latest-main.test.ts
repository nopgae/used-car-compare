import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

// 임시 저장소를 원격처럼 써서 같은 커밋이면 0, main이 앞서 나갔으면 1과 이유
test("is-latest-main.sh passes only when the built commit is still the tip of main", () => {
  const repo = mkdtempSync(join(tmpdir(), "latest-main-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "old");
  const old = git("rev-parse", "HEAD");
  const run = (sha: string) => spawnSync("scripts/is-latest-main.sh", [sha, repo], { encoding: "utf8" });
  expect(run(old).status).toBe(0);
  git("commit", "-q", "--allow-empty", "-m", "new");
  const r = run(old);
  expect(r.status).toBe(1);
  expect(r.stdout).toContain(`${old.slice(0, 7)}를 빌드했는데 main은 이미 ${git("rev-parse", "--short=7", "HEAD")}`);
});
