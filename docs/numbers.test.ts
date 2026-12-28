// README·METHODS에 손으로 옮겨 적은 검증 숫자가 data/metrics.json·clusters.json과 같은지 확인한다.
// `npm run evaluate`(또는 Actions의 evaluate 실행)로 숫자가 바뀌면 이 테스트가 실패해 문서를 같이 고치게 한다.
// /timing의 누적 낙찰 비율처럼 빌드 때 DB에서 바로 계산하는 숫자는 여기서 확인하지 못한다(95% 구간은 data/timing-ci.json으로 확인).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import clusters from "../data/clusters.json";
import m from "../data/metrics.json";
import tci from "../data/timing-ci.json";
import { globSync, readdirSync } from "node:fs";
import { grade, type EvalRecord } from "../eval/grade.ts";
import { compareTable, gradeDir, scoreLine } from "../eval/compare.ts";
import { docEval } from "../eval/docs-eval.ts";
import { docIndex } from "../lib/docs.ts";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const methods = readFileSync(new URL("./METHODS.md", import.meta.url), "utf8");

const p1 = (v: number) => `${(v * 100).toFixed(1)}%`;
const p1n = (v: number) => (v * 100).toFixed(1); // "26.1 / 24.6 / …%"처럼 % 없이 이어 쓰는 곳
const p0 = (v: number) => `${Math.round(v * 100)}%`;
const man = (won: number) => `${Math.round(won / 1e4)}만원`;
const n = (v: number) => v.toLocaleString("en-US");
const month = (d: string) => d.slice(0, 7);
const range = (xs: number[], f: (v: number) => string) => `${f(Math.min(...xs))}~${f(Math.max(...xs))}`;

const bt = m.backtest;
const sub = (k: keyof (typeof bt)[number]["minBidSubset"]) => bt.map((b) => b.minBidSubset[k]);
const latest = m.minBidSubset;
const fr = m.firstRoundSale;
const sil = (k: number) => clusters.silhouetteByK.find((s) => s.k === k)!.silhouette.toFixed(3);
const below = m.belowMinBid;

function expectIn(doc: string, name: string, snippets: string[]) {
  const missing = snippets.filter((s) => !doc.includes(s));
  expect(missing, `${name}에 없는 숫자(문서를 metrics.json에 맞춰 고칠 것)`).toEqual([]);
}

describe("README 숫자 = metrics.json", () => {
  it("가격 추정 walk-forward 표·최근 창 요약", () => {
    expectIn(readme, "README", [
      ...bt.map((b) => `| ${b.testFrom} ~ ${b.testTo} | ${n(b.compared)} | ${p1(b.model.medianApe)} | ${p1(b.baseline.medianApe)} | ${p1(b.model.interval80Coverage)} |`),
      `±20% 안 ${p1(m.model.within20pct)}(기준 ${p1(m.baseline.within20pct)}), 평균 절대오차 ${man(m.model.maeWon)}(${man(m.baseline.maeWon)})`,
    ]);
  });
  it("최저입찰가 하한 표", () => {
    const row = (label: string, k: keyof typeof latest) =>
      `| ${label} | ${p1(latest[k].medianApe)} | ${man(latest[k].maeWon)} | ${p1(latest[k].interval80Coverage)} | ${sub(k).map((s) => p1n(s.medianApe)).join(" / ")}% |`;
    expectIn(readme, "README", [
      row("하한 없음", "model"),
      row("그 회차 최저입찰가 하한 (채택)", "floorModel"),
      row("첫 회차 최저입찰가 하한 (시점도 첫 회차 개찰일)", "floorFirstModel"),
      row("최저입찰가를 설명변수로 넣은 식 + 하한", "minBidModel"),
      `${n(below.firstRound.n)}건 중 ${n(below.firstRound.below)}건(${p1(below.firstRound.below / below.firstRound.n)})`,
      `범위 적중이 ${range(sub("floorFirstModel").map((s) => s.interval80Coverage), (v) => String(Math.round(v * 100)))}%로`,
    ]);
  });
  it("첫 회차 낙찰 예측 표·합산", () => {
    const ab = (x: { auc: number; brier: number }) => `${x.auc.toFixed(2)} / ${x.brier.toFixed(3)}`;
    expectIn(readme, "README", [
      ...fr.backtest.map((b) => `| ${b.testFrom} ~ ${b.testTo} | ${n(b.n)} | ${p0(b.soldAtFirstRate)} | ${ab(b.overall)} | ${ab(b.band)} | ${ab(b.model)} |`),
      `일반 차량 ${n(fr.usableItems)}개`,
      `로지스틱 ${fr.pooled.model.auc.toFixed(2)}, 배율 구간표 ${fr.pooled.band.auc.toFixed(2)}`,
      `브라이어는 ${fr.pooled.model.brier.toFixed(3)}과 ${fr.pooled.band.brier.toFixed(3)}`,
      `오즈가 ${(2 ** fr.latestCoef[1].coef).toFixed(2)}배`,
    ]);
  });
  it("군집 실루엣", () => {
    expectIn(readme, "README", [`k=2 ${sil(2)}, k=3 ${sil(3)}, k=4 ${sil(4)}`, `k=8 ${sil(8)}`]);
  });
});

describe("METHODS 숫자 = metrics.json", () => {
  it("데이터 규모·하한 근거", () => {
    expectIn(methods, "METHODS", [
      `일반 차량 낙찰 ${n(m.counts.usableSales)}건`,
      `${n(below.sameRound.n)}건 중 ${n(below.sameRound.below)}건`,
      `${n(below.firstRound.n)}건 중 ${n(below.firstRound.below)}건(${p1(below.firstRound.below / below.firstRound.n)})`,
    ]);
  });
  it("가격 추정 표·하한·변형", () => {
    const fl = sub("floorFirstModel"), f = sub("floorModel"), mb = sub("minBidModel");
    const worse = fl.map((s, i) => (s.medianApe - f[i].medianApe) * 100);
    expectIn(methods, "METHODS", [
      ...bt.map((b) => `| ${month(b.testFrom)} ~ ${month(b.testTo)} | ${n(b.compared)} | ${p1(b.model.medianApe)} | ${p1(b.baseline.medianApe)} | ${p1(b.model.interval80Coverage)} |`),
      `${sub("model").map((s) => p1n(s.medianApe)).join(" / ")}% → **${f.map((s) => p1n(s.medianApe)).join(" / ")}%**`,
      `오차 중앙값이 ${fl.map((s) => p1n(s.medianApe)).join(" / ")}%로 ${range(worse, (v) => String(+v.toFixed(1)))}%p 나빠지고`,
      `80% 범위 적중은 ${range(fl.map((s) => s.interval80Coverage), (v) => String(Math.round(v * 100)))}%로`,
      `${mb.slice(0, 3).map((s) => p1n(s.medianApe)).join(" / ")}%로 더 좋았지만 최근 기간에 ${p1(mb[3].medianApe)}, 범위 적중 ${p1(mb[3].interval80Coverage)}`,
      `300만원 미만 ${p1(m.byPrice[0].floor)}, 300만~1,000만원 ${p1(m.byPrice[1].floor)}, 1,000만원 이상 ${p1(m.byPrice[2].floor)}`,
      m.byProperty.map((b) => `${b.label} ${n(b.n)}건 ${p1(b.medianApe)} · ${b.bias > 0 ? "+" : "-"}${p1(Math.abs(b.bias))} · ${p1(b.interval80Coverage)}`).join(", "),
      `4개 기간 ${range(bt.map((b) => b.model.medianApe), (v) => p1n(v))}%`,
      `${range(bt.map((b) => b.baseline.medianApe), (v) => p1n(v))}%였고`,
      `하한을 걸면 ${range(f.map((s) => s.medianApe), (v) => p1n(v))}%`,
    ]);
  });
  it("첫 회차 낙찰 예측", () => {
    const cal = fr.calibration.model.find((c) => c.from === 0.5)!;
    const high = fr.calibration.model.filter((c) => c.from >= 0.8);
    expectIn(methods, "METHODS", [
      ...fr.backtest.map((b) => `| ${month(b.testFrom)} ~ ${month(b.testTo)} | ${n(b.n)} | ${p0(b.soldAtFirstRate)} | ${b.band.auc.toFixed(2)} | ${b.model.auc.toFixed(2)} |`),
      `AUC 로지스틱 ${fr.pooled.model.auc.toFixed(2)}, 배율 구간표 ${fr.pooled.band.auc.toFixed(2)}`,
      `브라이어는 ${fr.pooled.model.brier.toFixed(3)}과 ${fr.pooled.band.brier.toFixed(3)}`,
      `오즈가 ${(2 ** fr.latestCoef[1].coef).toFixed(2)}배`,
      `예측 ${p0(cal.predicted!)}에 실제 ${p0(cal.actual!)}`,
    ]);
    // "80% 이상 구간은 실제와 2%p 안에서 맞지만"
    expect(Math.max(...high.map((c) => Math.abs(c.predicted! - c.actual!)))).toBeLessThan(0.02);
  });
  it("군집 실루엣", () => {
    expectIn(methods, "METHODS", [`k=2 ${sil(2)}, k=3 ${sil(3)}, k=4 ${sil(4)} … k=8 ${sil(8)}`]);
  });
});

describe("README·METHODS /timing 숫자 = timing-ci.json", () => {
  const row = (l: string) => tci.rows.find((r) => r.label === l)!;
  const i = (k: number) => tci.grid.indexOf(k);
  const at = (l: string, k: number) => { const r = row(l); return `${p1(r.sold[i(k)])}(${p1n(r.soldCI[i(k)][0])}~${p1(r.soldCI[i(k)][1])})`; };
  const all = row("전체"), bk = row("파산자산"), e = tci.ends, km = tci.kaplanMeier;
  it("README 본문", () => {
    expectIn(readme, "README", [
      `카플란-마이어로는 10회차까지 ${p1(km[i(10)])}가 나와`,
      `개찰 ${tci.dataEnd}까지, 첫 회차가 2018-04-01 이후인 물건 ${n(all.n)}개, 진행 중 ${n(e.open)}개, 수의계약 단계에서 끝 ${n(e.private)}개, 더 공고되지 않음 ${n(e.stopped)}개, 괄호는 물건 단위 부트스트랩 ${tci.reps}회`,
      `1회차 낙찰 ${at("전체", 1)}, 3회차까지 ${at("전체", 3)}, 10회차까지 ${at("전체", 10)}(카플란-마이어로는 3회차 ${p1(km[i(3)])}·10회차 ${p1(km[i(10)])})`,
      `파산자산(${n(bk.n)}개)은 1회차 ${at("파산자산", 1)}, 3회차까지 ${at("파산자산", 3)}`,
    ]);
  });
  it("METHODS 본문", () => {
    expectIn(methods, "METHODS", [
      `수집 끝 60일 안, ${n(e.open)}개`, `수의계약 단계로 넘어감 ${n(e.private)}개, 더 공고되지 않음 ${n(e.stopped)}개`,
      `카플란-마이어로는 ${p1(km[i(10)])}, 경쟁 위험으로는 ${p1(all.sold[i(10)])}입니다(3회차까지 ${p1(km[i(3)])} → ${p1(all.sold[i(3)])}). 1회차 비율(${p1(all.sold[i(1)])})`,
      `물건 ${n(all.n)}개, 누적 비율은 \`data/timing-ci.json\`·개찰 ${tci.dataEnd}까지`,
      `1회차까지 ${p1(all.sold[i(1)])}, 3회차까지 ${p1(all.sold[i(3)])}가 팔리고, ${p1(all.ended)}는 10회차까지`,
      `파산자산(${n(bk.n)}개)은 1회차 ${p1(bk.sold[i(1)])}, 3회차까지 ${p1(bk.sold[i(3)])}`,
      `누적 낙찰이 ${p1(km[i(10)])}로 나와`, `바꾼 뒤 ${p1(all.sold[i(10)])}입니다`,
    ]);
  });
  it("METHODS 95% 구간 줄", () => {
    expectIn(methods, "METHODS", [
      `${tci.reps}번 다시 계산`, `전체는 1회차 ${at("전체", 1)}, 3회차 ${at("전체", 3)}, 10회차 ${at("전체", 10)}`,
      `물건이 ${n(row("파산자산").n)}개뿐인 파산자산은 3회차 ${at("파산자산", 3)}`,
    ]);
  });
});

describe("README 첫 화면 숫자·에이전트 평가 = data/", () => {
  it("숫자 표", () => {
    const all = tci.rows.find((r) => r.label === "전체")!;
    expectIn(readme, "README", [
      `${n(m.counts.compared)}건을 그 전 데이터로만 학습해 맞힘 | ${p1(m.model.medianApe)} (기존 연식 ±2년 평균 방식 ${p1(m.baseline.medianApe)}), 80% 범위 적중 ${p1(m.model.interval80Coverage)}`,
      `최저입찰가가 있는 ${n(m.minBidSubset.floorModel.n)}건, 그 회차 최저입찰가를 하한으로 | ${p1(m.minBidSubset.floorModel.medianApe)}`,
      `물건 ${n(all.n)}개) | ${p1(all.sold[0])} (95% 구간 ${p1n(all.soldCI[0][0])}~${p1(all.soldCI[0][1])})`,
    ]);
  });
  it("평가 점수 = data/agent-eval 채점 결과(README·EVAL.md)", () => {
    const dir = new URL("../data/agent-eval/", import.meta.url);
    const gs = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => grade(JSON.parse(readFileSync(new URL(f, dir), "utf8")) as EvalRecord));
    const keys = gs.flatMap((g) => g.keys);
    const score = `통과 ${gs.filter((g) => g.pass).length}/${gs.length}`;
    expectIn(readme, "README", [`${score} (맞는 도구 ${gs.filter((g) => g.toolOk).length}/${gs.length}, 핵심 숫자 ${keys.filter((k) => k.ok).length}/${keys.length})`]);
    expectIn(readFileSync(new URL("./EVAL.md", import.meta.url), "utf8"), "EVAL.md", [score]);
  });
});

describe("고친 뒤 다시 돌린 평가 = data/agent-eval-v2 채점(EVAL.md·README)", () => {
  it("전후 표·점수·호출 수", () => {
    const [b, a] = [gradeDir("data/agent-eval"), gradeDir("data/agent-eval-v2")];
    const calls = (gs: typeof a) => gs.reduce((s, g) => s + g.tools.length, 0);
    const q07 = (gs: typeof a) => gs.find((g) => g.id === "q07")!.tools.length;
    expectIn(readFileSync(new URL("./EVAL.md", import.meta.url), "utf8"), "EVAL.md", [compareTable(b, a), `전: ${scoreLine(b)}`, `뒤: ${scoreLine(a)}`]);
    expectIn(readme, "README", [`다시 돌림: 통과 ${a.filter((g) => g.pass).length}/${a.length}, 도구 호출 ${calls(b)}번 → ${calls(a)}번(q07 ${q07(b)}번 → ${q07(a)}번)`]);
  });
});

describe("문서 검색 평가 숫자 = 지금 문서로 다시 잰 값(SEARCH-EVAL·README)", () => {
  it("띄어쓰기 / 조사 떼기 hit@1·hit@3", () => {
    const [w, j] = (["word", "josa"] as const).map((mode) => docEval(docIndex(process.cwd(), mode)));
    expectIn(readFileSync(new URL("./SEARCH-EVAL.md", import.meta.url), "utf8"), "SEARCH-EVAL.md", [
      `| 띄어쓰기 그대로 | ${w.hit1}/${w.n} | ${w.hit3}/${w.n} |`, `| 한글 조사 떼기(채택) | ${j.hit1}/${j.n} | ${j.hit3}/${j.n} |`,
    ]);
    expectIn(readme, "README", [`hit@1 ${j.hit1}/${j.n}, hit@3 ${j.hit3}/${j.n} (조사 떼기 전 hit@1 ${w.hit1}/${w.n}, hit@3 ${w.hit3}/${w.n})`]);
  });
});

describe("README·METHODS 테스트 수 = 저장소의 테스트 수", () => {
  // 테스트를 더한 커밋에서 문서 숫자도 같이 고치게 한다. it(·test( 로 시작하는 줄을 센다.
  // shortcut: it.each처럼 한 줄이 여러 테스트가 되는 건 못 센다(지금은 없음). 쓰게 되면 vitest --reporter=json 결과로 바꿀 것.
  it("Vitest N개", () => {
    const root = new URL("..", import.meta.url);
    const files = globSync("**/*.test.{ts,tsx}", { cwd: root, exclude: (f) => f === "node_modules" || f === ".next" || f === "out" });
    const count = files.reduce((t, f) => t + (readFileSync(new URL(f, root), "utf8").match(/^\s*(it|test)(\.only|\.skip)?\(/gm)?.length ?? 0), 0);
    const said = [...readme.matchAll(/Vitest (\d+)개/g), ...methods.matchAll(/테스트 (\d+)개/g)].map((x) => Number(x[1]));
    expect(said.length).toBeGreaterThan(0);
    expect(said, "README·METHODS의 테스트 수를 실제 수로 고칠 것").toEqual(said.map(() => count));
  });
});

// MLOPS.md의 숫자는 v1 카드(고치지 않는 파일)와 저장된 드리프트 보고서에서 온다. 드리프트를 다시 돌려 커밋하면 문서도 고칠 것
it("MLOPS.md 숫자 = models/v1/card.json·data/drift.json·bias-check.json", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const doc = read("docs/MLOPS.md"), card = JSON.parse(read("models/v1/card.json")), d = JSON.parse(read("data/drift.json")), b = JSON.parse(read("data/bias-check.json"));
  const sign = (v: number) => `${v > 0 ? "+" : ""}${p1(v)}`;
  const row = (label: string, s: { n: number; medianApe: number; bias: number; coverage: number }) => `| ${label} | ${n(s.n)} | ${p1(s.medianApe)} | ${sign(s.bias)} | ${p1(s.coverage)} |`;
  const { inputs: i, logged: { score: l } } = d, psis = d.history.flatMap((h: { psi: Record<string, number> }) => Object.values(h.psi)) as number[];
  expectIn(doc, "MLOPS", [
    ...card.windows.map((w: { trainBefore: string } & Parameters<typeof row>[1]) => row(w.trainBefore.slice(0, 10), w)), row("합산", card.pooled),
    `낙찰 ${n(card.data.rows)}행 중 ${n(card.data.sales)}건(${card.data.through.slice(0, 10)} 개찰까지)`, `그때 있던 점검 ${card.checks.length}개를`, `계수 ${card.groups}개 계열`,
    `낙찰 ${n(i.n)}건을 그 앞 1년 ${n(i.nRef)}건과`, `차령 ${i.age.psi.toFixed(3)}, 주행거리 ${i.km.psi.toFixed(3)}, 재산 유형 ${i.property.psi.toFixed(3)}`,
    `예측 ${l.n}건:** 오차 중앙값 ${p1(l.medianApe)}, 80% 범위 적중 ${p1(l.coverage)}`, `치우침은 ${sign(l.bias)}로`, `지난 8개 분기의 최댓값 ${Math.max(...d.history.map((h: { psi: { age: number } }) => h.psi.age)).toFixed(3)}`,
    `예측 ${b.logged.n}건의 치우침 ${sign(b.logged.bias)}(95% 구간 ${b.logged.ci95.map(sign).join("~")}), 최근 검증 창 ${n(b.windows[3].n)}건 ${sign(b.windows[3].bias)}(${b.windows[3].ci95.map(sign).join("~")})`,
    `3분기 ${sign(b.priceLevel.all["2026Q3"])}, 4분기 ${sign(b.priceLevel.all["2026Q4"])}`, `불용품만 봐도 4분기 ${sign(b.priceLevel.disposedOnly["2026Q4"])}`, `연 단위로 세면 ${sign(b.priceLevel.wholeYearAge["2026Q4"])}`,
    `2024년 4분기도 ${sign(b.priceLevel.all["2024Q4"])}였다가 다음 분기에 ${sign(b.priceLevel.all["2025Q1"])}`, `${b.risingTrend.groups}개 계열 중 ${b.risingTrend.rising}개`,
    `1분기 ${b.medianBidders["2026Q1"]}명에서 4분기 ${b.medianBidders["2026Q4"]}명`,
    ...[...b.experiment.windows, { from: "합산", ...b.experiment.pooled }].map((w) => `| ${w.from} | ${["now", "held", "level"].map((k) => `${p1(w[k].medianApe)} · ${sign(w[k].bias)}`).join(" | ")} |`),
    `${psis.length}개 값 중 이를 넘은 것은 ${psis.filter((v) => v > 0.2).length}개(재산 유형 ${Math.max(...psis).toFixed(3)})`,
  ]);
  expect(d.afterTraining.score).toBeNull();
});

// CHALLENGER.md의 표도 저장된 결과와 같아야 한다
it("CHALLENGER.md 표 = data/challenger.json·bench-lightgbm.json", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const doc = read("docs/CHALLENGER.md"), c = JSON.parse(read("data/challenger.json")), b = JSON.parse(read("data/bench-lightgbm.json"));
  expect(b.testTo).toBe(c.testTo);
  for (const k of ["once", "monthly"]) for (const w of [...c[k].windows, c[k].pooled4])
    expect(doc).toContain([w.plain.now, w.plain.pooled].map(p1).join(" | "));
  for (const k of ["once", "monthly"]) for (const w of [...c[k].windows, c[k].pooled4])
    expect(doc).toContain([w.floor.now, w.floor.pooled].map(p1).join(" | "));
  expect(doc).toContain(`| LightGBM | ${[...b.windows, b.pooled4].map((w: { medianApe: number }) => p1(w.medianApe)).join(" | ")} |`);
});

it("ADR 0020의 앞뒤 오차 = data/regroup.json", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const doc = read("docs/adr/0020-electric-groups.md"), r = JSON.parse(read("data/regroup.json"));
  for (const x of [r.test.all, r.test.touchedGroups, r.test.movedCars]) expect(doc).toContain(`| ${x.before.n.toLocaleString("en-US")} | ${p1(x.before.medianApe)} | ${p1(x.after.medianApe)} |`);
  for (const g of ["투싼", "레이", "쏘나타", "아반떼", "레이 전기", "SM3 전기", "K5 하이브리드"].map((n) => r.groups.find((x: { group: string }) => x.group === n)))
    expect(doc).toContain(`| ${g.group} | ${g.trainBefore.toLocaleString("en-US")} → ${g.trainAfter.toLocaleString("en-US")} | ${g.tested} | ${p1(g.medianApeBefore)} | ${p1(g.medianApeAfter)} |`);
  expect([r.sales.all, r.sales.moved, r.sales.movedInTraining]).toEqual([47247, 104, 93]);
});
