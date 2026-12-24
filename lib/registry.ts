// 낙찰가 모델의 버전 보관함(기본 models/). 버전마다 폴더 하나: model.json(계수) + card.json(설명). 지금 쓰는 버전은 current.json이 가리킨다.
// 버전 폴더는 만든 뒤 고치지 않는다. 승격·되돌리기는 current.json만 바꾼다.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeBids, type BidsFile, type GroupModel, type ModelsFile } from "./data.ts";
import { checkData, cutoffs, gate, guessFolds, lastSale, score, SETTINGS, trainFolds, trainGroups, usable, type Check, type Gate, type Score } from "./mlops.ts";

export type Model = { groups: GroupModel[] };
export type Card = {
  version: string; createdAt: string; code: { commit: string; dirty: boolean };
  data: { exportedAt: string; from: string; through: string; rows: number; sales: number; sha256: string };
  settings: typeof SETTINGS; groups: number; modelSha256: string; checks: Check[];
  windows: ({ trainBefore: string } & Score)[]; pooled: Score;
  gate: (Gate & { against: string }) | null; // null = 비교할 버전이 없던 첫 버전
  mlflowRunId: string | null;
};
type Current = { version: string; history: { at: string; action: "promote" | "rollback"; version: string; from: string | null }[] };

export const MODELS_DIR = "models";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const read = (...path: string[]) => JSON.parse(readFileSync(join(...path), "utf8"));
const num = (v: string) => Number(v.slice(1));

export const versions = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((v) => /^v\d+$/.test(v)).sort((a, b) => num(a) - num(b)) : [];
export const current = (dir: string): Current | null => (existsSync(join(dir, "current.json")) ? read(dir, "current.json") : null);

export function load(dir: string, version: string): { card: Card; model: Model } {
  if (!versions(dir).includes(version)) throw new Error(`${version} 버전이 없습니다(있는 버전: ${versions(dir).join(", ") || "없음"})`);
  const text = readFileSync(join(dir, version, "model.json"), "utf8"), card: Card = read(dir, version, "card.json");
  if (sha(text) !== card.modelSha256) throw new Error(`${version}의 model.json이 card.json의 지문과 다릅니다(손으로 고쳤거나 깨진 파일)`);
  return { card, model: JSON.parse(text) };
}
export function loadCurrent(dir: string) {
  const now = current(dir);
  if (!now) throw new Error("승격된 모델이 없습니다: npm run model -- train 뒤 npm run model -- promote v1");
  return load(dir, now.version);
}

// 사이트의 models.json. scripts/export.ts가 쓴다
export function siteModels(dir: string, generatedAt: string): { card: Card; file: ModelsFile } {
  const { card, model } = loadCurrent(dir);
  return { card, file: { generatedAt, groups: model.groups } };
}

// 같은 폴더에 임시로 다 쓴 뒤 이름만 바꾼다: 중간에 멈춰도 반쯤 쓴 파일이 보이지 않는다
function writeWhole(path: string, text: string) {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}
function saveVersion(dir: string, card: Card, modelText: string) {
  const temp = mkdtempSync(join(dir, ".tmp-"));
  writeFileSync(join(temp, "model.json"), modelText);
  writeFileSync(join(temp, "card.json"), JSON.stringify(card, null, 2) + "\n");
  try {
    renameSync(temp, join(dir, card.version)); // 안에 파일이 있는 폴더 위로는 옮겨지지 않는다
  } catch (e) {
    throw new Error(`${card.version}이 그사이 만들어져 저장하지 않았습니다. train을 다시 실행하세요`, { cause: e });
  }
}

export class DataCheckError extends Error {
  checks: Check[];
  constructor(checks: Check[]) {
    super(`데이터 점검 실패, 학습하지 않음: ${checks.filter((c) => !c.ok).map((c) => `${c.name} ${c.value}(기준 ${c.limit})`).join(", ")}`);
    this.checks = checks;
  }
}

// 점검 → 시간순 검증 → 전체 학습 → 승격 검사 → 기록 → 버전 저장. 지금 쓰는 버전은 바꾸지 않는다(promote가 따로 한다).
// record: 실행 기록(MLflow)을 남기고 실행 번호를 돌려준다. 실패하면 던지고, 그러면 버전도 남지 않는다.
export function train(o: { file: BidsFile; dir: string; now: Date; code: Card["code"]; record: (card: Card, model: Model) => string | null }) {
  const existing = versions(o.dir);
  if (existing.length && !current(o.dir)) throw new Error(`버전(${existing.join(", ")})은 있는데 쓰는 버전이 없어 승격 검사를 할 수 없습니다. 첫 버전이면 promote ${existing[0]}, 아니면 git에서 models/current.json을 되살리세요`);
  const bids = decodeBids(o.file), live = existing.length ? loadCurrent(o.dir) : null;
  const checks = checkData(bids, o.file.generatedAt, live?.card.data);
  if (checks.some((c) => !c.ok)) throw new DataCheckError(checks);

  const sales = usable(bids), model: Model = { groups: trainGroups(sales) }, text = JSON.stringify(model);
  const cuts = cutoffs(sales), guesses = guessFolds(trainFolds(sales, cuts), sales);
  const verdict = live && { against: live.card.version, ...gate({ groups: live.model.groups, through: live.card.data.through, windows: live.card.windows, pooled: live.card.pooled }, sales) };
  // 계수가 지금 쓰는 버전과 같고 검사도 통과하면 새 버전을 만들 이유가 없다
  const same = live !== null && verdict!.ok && JSON.stringify(live.model.groups) === JSON.stringify(model.groups);
  const card: Card = {
    version: same ? live.card.version : `v${existing.length ? num(existing.at(-1)!) + 1 : 1}`, createdAt: o.now.toISOString(), code: o.code,
    data: {
      exportedAt: o.file.generatedAt, from: sales.reduce((m, s) => (s.soldAt < m ? s.soldAt : m), sales[0].soldAt).toISOString(), through: lastSale(sales).toISOString(),
      rows: bids.length, sales: sales.length, sha256: sha(JSON.stringify(sales)),
    },
    settings: SETTINGS, groups: model.groups.length, modelSha256: sha(text), checks,
    windows: cuts.map((trainBefore, i) => ({ trainBefore, ...score(guesses[i])! })), pooled: score(guesses.flat())!, gate: verdict, mlflowRunId: null,
  };
  card.mlflowRunId = o.record(card, model);
  if (!same) {
    mkdirSync(o.dir, { recursive: true });
    saveVersion(o.dir, card, text);
  }
  return { card, created: !same };
}

function point(dir: string, version: string, action: "promote" | "rollback", at: Date) {
  const now = current(dir);
  const next: Current = { version, history: [...(now?.history ?? []), { at: at.toISOString(), action, version, from: now?.version ?? null }] };
  writeWhole(join(dir, "current.json"), JSON.stringify(next, null, 2) + "\n");
}

export function promote(dir: string, version: string, at: Date) {
  const { card } = load(dir, version), live = current(dir)?.version ?? null;
  if (version === live) throw new Error(`${version}은 이미 쓰는 중입니다`);
  // 검사 없는 카드는 보관함이 비어 있을 때 만든 첫 버전뿐이다
  if (!card.gate && version !== versions(dir)[0]) throw new Error(`${version}은 승격 검사를 받지 않았습니다`);
  if (card.gate && !card.gate.ok) throw new Error(`${version} 승격 거절: ${card.gate.reasons.join(", ")}`);
  if ((card.gate?.against ?? null) !== live) throw new Error(`${version}은 ${card.gate?.against ?? "빈 상태"}과 비교한 버전인데 지금은 ${live}입니다: npm run model -- train으로 다시 비교하세요`);
  point(dir, version, "promote", at);
}

// 한 번이라도 승격됐던 버전으로만 돌아간다. 아니면 되돌리기가 승격 검사를 건너뛰는 길이 된다
export function rollback(dir: string, version: string, at: Date) {
  load(dir, version);
  const now = current(dir);
  if (version === now?.version) throw new Error(`${version}은 이미 쓰는 중입니다`);
  if (!now?.history.some((h) => h.version === version)) throw new Error(`${version}은 쓴 적이 없어 되돌릴 수 없습니다`);
  point(dir, version, "rollback", at);
}
