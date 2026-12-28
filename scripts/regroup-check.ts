// 전기·하이브리드·수소차가 휘발유 계열에 섞여 있던 것을 나누기 전과 뒤를 같은 낙찰로 비교한다(DB 없이 public/data/bids.json만 읽음).
//   node scripts/regroup-check.ts   → data/regroup.json
// 고친 행의 옛 계열을 파일에 남겨 두고, 이미 고친 데이터에서는 그것으로 앞 상태를 되살려 다시 계산한다.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { decodeBids, type Bid, type BidsFile } from "../lib/data.ts";
import { MIN_TRAIN } from "../lib/estimate.ts";
import { cutoffs, guessFolds, score, trainFolds, usable, type Guess, type Usable } from "../lib/mlops.ts";
import { modelGroup } from "../lib/onbid.ts";

type Changed = { id: string; from: string | null; to: string | null };
const OUT = new URL("../data/regroup.json", import.meta.url), file = JSON.parse(readFileSync(new URL("../public/data/bids.json", import.meta.url), "utf8")) as BidsFile;
const saved = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, "utf8")) as { changed: Changed[] }).changed : [], old = new Map(saved.map((c) => [c.id, c.from]));
const bids = decodeBids(file), regroup = (f: (b: Bid) => string | null): Bid[] => bids.map((b) => ({ ...b, group: f(b) }));
const was = regroup((b) => (old.has(b.id) ? old.get(b.id)! : b.group)), now = regroup((b) => modelGroup(b.model, b.name, b.fuel));
const changed: Changed[] = was.flatMap((b, i) => (b.group === now[i].group ? [] : [{ id: b.id, from: b.group, to: now[i].group }]));

const run = (sales: Usable[]) => { const cuts = cutoffs(sales); return { cuts, folds: guessFolds(trainFolds(sales, cuts), sales) }; };
const A = usable(was), B = usable(now), before = run(A), after = run(B), moved = new Set(changed.map((c) => c.id));
const touched = new Set(changed.flatMap((c) => [c.from, c.to])), groupOf = new Map([...A, ...B].map((s) => [s.id, s.group])), wasGroup = new Map(A.map((s) => [s.id, s.group]));
// 두 쪽 다 값을 낸 같은 낙찰만 견준다
const a = new Map(before.folds.flat().map((g) => [g.id, g])), b = new Map(after.folds.flat().map((g) => [g.id, g]));
const pair = (ids: string[]) => ({ before: score(ids.map((i) => a.get(i)!)), after: score(ids.map((i) => b.get(i)!)) });
const both = [...a.keys()].filter((i) => b.has(i)), near = both.filter((i) => touched.has(groupOf.get(i)!) || touched.has(wasGroup.get(i)!));
const only = (x: Map<string, Guess>, y: Map<string, Guess>) => score([...x.values()].filter((g) => !y.has(g.id)));
const count = (sales: Usable[], g: string | null) => sales.filter((s) => s.group === g).length;

const out = {
  dataGeneratedAt: file.generatedAt, sales: { all: bids.length, moved: changed.length, movedInTraining: B.filter((s) => moved.has(s.id)).length },
  moves: [...Map.groupBy(changed, (c) => `${c.from} → ${c.to}`)].map(([move, cs]) => ({ move, rows: cs.length, inTraining: B.filter((s) => cs.some((c) => c.id === s.id)).length })).sort((x, y) => y.rows - x.rows),
  groups: [...touched].filter((g) => g !== null).sort((x, y) => x.localeCompare(y, "ko")).map((g) => {
    const ids = both.filter((i) => groupOf.get(i) === g);
    return { group: g, trainBefore: count(A, g), trainAfter: count(B, g), priced: count(B, g) >= MIN_TRAIN, tested: ids.length, ...(ids.length ? { medianApeBefore: pair(ids).before!.medianApe, medianApeAfter: pair(ids).after!.medianApe } : {}) };
  }),
  test: {
    windowsFrom: before.cuts.map((c) => c.slice(0, 10)), all: pair(both), latestWindow: pair(both.filter((i) => before.folds.at(-1)!.some((g) => g.id === i))),
    touchedGroups: pair(near), movedCars: pair(both.filter((i) => moved.has(i))), othersInTouchedGroups: pair(near.filter((i) => !moved.has(i))),
    lostPrice: only(a, b), gainedPrice: only(b, a),
  },
  changed,
};
writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
console.table(out.moves); console.table(out.groups); console.log(JSON.stringify(out.test, null, 1), out.sales);
