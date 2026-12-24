// 낙찰가 모델 운영. DB 없이 사이트용 JSON(public/data)만 읽는다. 설명은 docs/MLOPS.md.
//   npm run model -- train          점검 → 시간순 검증 → 학습 → 승격 검사 → MLflow 기록 → 버전 저장
//   npm run model -- promote v2     통과한 버전을 쓰기로 함(사람이 실행)
//   npm run model -- rollback v1    전에 쓰던 버전으로 되돌림
//   npm run model -- drift          드리프트 보고서 → data/drift.json
//   npm run model -- list
// 훈련용 폴더로 돌리려면 --data <폴더> --models <폴더> (진짜 보관함과 data/drift.json은 건드리지 않음)
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { decodeBids, type BidsFile, type LiveFile } from "../lib/data.ts";
import { drift } from "../lib/mlops.ts";
import { current, load, loadCurrent, MODELS_DIR, promote, rollback, train, versions, type Card, type Model } from "../lib/registry.ts";

const { positionals: [command, version = ""], values } = parseArgs({
  allowPositionals: true, options: { data: { type: "string", default: "public/data" }, models: { type: "string", default: MODELS_DIR } },
});
const dir = values.models;
const json = (name: string) => JSON.parse(readFileSync(join(values.data, name), "utf8"));
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();

const record = (card: Card, model: Model): string =>
  execFileSync("uv", ["run", "--no-project", "scripts/mlflow-log.py", join(resolve(dir), "mlflow")], {
    input: JSON.stringify({ card, model }), encoding: "utf8", maxBuffer: 1e8, stdio: ["pipe", "pipe", "inherit"],
  }).trim().split("\n").at(-1)!;

const commands: Record<string, () => void> = {
  train() {
    const code = { commit: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain", "--", "lib", "scripts") !== "" };
    const { card, created } = train({ file: json("bids.json") as BidsFile, dir, now: new Date(), code, record });
    for (const c of card.checks) console.log(`통과  ${c.name}: ${c.value} (기준 ${c.limit})`);
    console.table([...card.windows.map((w) => ({ "학습 마감": w.trainBefore.slice(0, 10), ...w })), { "학습 마감": "합산", ...card.pooled }], ["학습 마감", "n", "medianApe", "bias", "coverage"]);
    const g = card.gate;
    console.log(`${card.version} ${created ? "만듦" : "그대로(같은 모델이라 새 버전 없음)"} · 학습 ${card.data.sales}건(${card.data.through.slice(0, 10)}까지) · MLflow ${card.mlflowRunId}`);
    if (!created && card.version === current(dir)?.version) return console.log("지금 쓰는 버전과 같음");
    if (!g) return console.log(`첫 버전이라 비교 없음. 쓰려면: npm run model -- promote ${card.version}`);
    for (const [i, w] of [...g.windows, g.pooled!].entries()) console.log(`  ${i < g.windows.length ? `창 ${i + 1}` : "합산"}: 지금(${g.against}) ${pct(w.now.medianApe)} → 새 모델 ${pct(w.next.medianApe)} (${w.now.n}건)`);
    if (g.ok) return console.log(`승격 검사 통과. 쓰려면: npm run model -- promote ${card.version}`);
    console.log(`승격 거절: ${g.reasons.join(", ")}`);
    process.exitCode = 1;
  },
  promote() { promote(dir, version, new Date()); console.log(`지금 쓰는 버전: ${version}`); },
  rollback() { rollback(dir, version, new Date()); console.log(`지금 쓰는 버전: ${version}(되돌림)`); },
  list() {
    for (const v of versions(dir)) {
      const { card: c } = load(dir, v);
      console.log(`${v === current(dir)?.version ? "*" : " "} ${v} · ${c.data.through.slice(0, 10)}까지 ${c.data.sales}건 · 오차 중앙값 ${pct(c.pooled.medianApe)} · ${!c.gate ? "첫 버전" : c.gate.ok ? "통과" : "거절"}`);
    }
  },
  drift() {
    const { card, model } = loadCurrent(dir), bids = json("bids.json") as BidsFile;
    const report = drift(decodeBids(bids), (json("live.json") as LiveFile).scored, { version: card.version, groups: model.groups, trainedThrough: card.data.through, medianApe: card.pooled.medianApe });
    console.log(JSON.stringify(report, null, 1));
    if (dir === MODELS_DIR) writeFileSync("data/drift.json", JSON.stringify(report, null, 2) + "\n");
    console.log(report.alerts.length ? `경고 ${report.alerts.length}건: ${report.alerts.join(" / ")}` : "기준을 넘은 것 없음");
  },
};
try {
  if (!commands[command]) throw new Error("사용: npm run model -- train | promote <버전> | rollback <버전> | drift | list");
  commands[command]();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
