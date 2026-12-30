// 입찰 판단(/advice): 공고 글에서 차 상태를 규칙으로 뽑고, 수리비·세금·탁송비를 빼 '얼마까지 적어도 되나'를 계산한다.
// AI를 쓰지 않는다. 금액은 출처(주소·날짜)가 있는 것만 미리 채우고, 없으면 null로 둬 사용자가 넣게 한다(docs/adr/0024).
import type { Listing } from "./data";
import { scrapLine, type CarDetail } from "./detail.ts";
import { LOT_OR_SCRAP } from "./estimate.ts";
import { km, won } from "./format.ts";
import { normalizeMaker } from "./onbid.ts";

export type Range = { low: number; high: number }; // 원
export type Source = { name: string; date: string; url?: string };
const man = (low: number, high = low): Range => ({ low: low * 10_000, high: high * 10_000 });

export const SOURCES = {
  tax: { name: "지방세법 제12조(승용 7%, 경차 4%, 그 밖 5%)", date: "2026-07-01 시행", url: "https://www.law.go.kr/법령/지방세법/제12조" },
  taxBase: { name: "지방세법 시행령 제18조의3(공매는 낙찰가가 기준)", date: "2026-12-03 시행", url: "https://www.law.go.kr/법령/지방세법시행령/제18조의3" },
  transfer: { name: "강남구청 이전등록 안내(인지 3,000원 + 증지 최대 1,500원 + 번호판 최대 21,700원)", date: "2025-06-09", url: "https://www.gangnam.go.kr/board/B_000060/3729/view.do?mid=ID03_0" },
  towLow: { name: "탁송 시작가 모음(서울↔인천 25,000원부터)", date: "2026-10-07", url: "https://seouna.com/%EC%9E%90%EB%8F%99%EC%B0%A8-%ED%83%81%EC%86%A1-%EB%B9%84%EC%9A%A9/" },
  towHigh: { name: "부산→서울 탁송 이용 기록(14만~20만원)", date: "2026-12-30 확인", url: "https://kdaeri.co.kr/%eb%b6%80%ec%82%b0%ec%84%9c%ec%9a%b8%ed%83%81%ec%86%a1%eb%b9%84/" },
} satisfies Record<string, Source>;

// ── 공고 글 읽기 ──────────────────────────────────────────────

type Kind = "inspect" | "price" | "ask" | "option";
// inspect: 범위를 말할 수 없어 점검이 먼저. price: 출처 있는 금액. ask: 금액을 사용자가 넣어야 계산됨. option: 안 고쳐도 타는 데 지장이 적어 비워 두면 0원
export type Finding = { key: string; label: string; kind: Kind; lines: string[]; cost: Range | null; source?: Source };
type Rule = { key: string; label: string; kind: Kind; re: RegExp; not?: RegExp; cost?: Range; source?: Source };

const DAEJEON = (name: string, date: string, slug: string): Source => ({ name: `${name}(대전 정비 견적 모음)`, date, url: `https://7269.kr/blog/${encodeURIComponent(slug)}` });
const NONE = /없|무$|아님|아닌|불필요/;

// 조각(쉼표·괄호로 나눈 말)마다 위에서부터 보고, 맞은 말은 지운 뒤 다음 규칙을 본다: '고전압배터리 불량'을 보통 배터리로 또 세지 않게.
// shortcut: 정해 둔 표현만 찾는다. 새 표현은 놓치므로 화면은 '이상 없음'이라고 말하지 않는다. 놓친 문장은 advice.test.ts에 더하고 고칠 것.
const RULES: Rule[] = [
  { key: "start", label: "시동이 안 걸림", kind: "inspect", re: /시동[^\n]{0,10}(불능|불가|불량|안 ?걸|걸리지 ?않|안 ?됨)/ },
  { key: "flood", label: "침수·전손", kind: "inspect", re: /침수|전손/, not: NONE },
  { key: "hv", label: "전기차 배터리 이상", kind: "inspect", re: /(고전압|메인|전기|구동)[^\n]{0,2}(배터리|밧데리)[^\n]{0,8}(불량|저하|고장|교체|교환|이상)|충전 ?불(량|가)/ },
  { key: "engine", label: "엔진 이상", kind: "inspect", re: /엔진[^\n]{0,8}(고장|이상(?! ?없)|불량|경고등|소모|누유)|경고등 ?점등|고장 ?코드/ },
  { key: "gear", label: "변속기·클러치 이상", kind: "inspect", re: /(변속|미션|클러치)[^\n]{0,6}(불가|불량|불능|고장|이상(?! ?없))/ },
  { key: "steer", label: "조향·제동 이상", kind: "inspect", re: /(조향|핸들|브레이크|제동)[^\n]{0,8}(불량|고장|이상(?! ?없))/ },
  { key: "fuel", label: "다른 연료를 넣은 적 있음", kind: "inspect", re: /혼유/ },
  { key: "frame", label: "하부·프레임 부식", kind: "inspect", re: /(하부|프레임)[^\n]{0,8}부식/, not: NONE },
  { key: "drive", label: "운행할 수 없음", kind: "inspect", re: /(?<!구급차[^\n]{0,8})운행[이은]? ?(불가|불능)/ },
  { key: "tow", label: "견인해야 옮길 수 있음", kind: "inspect", re: /견인[이은]? ?(요망|필요(?! ?여부)|요함)|견인차량 ?필요 ?여부 ?: ?필요/ },
  { key: "bad", label: "공고가 '상태 불량'이라고 적음", kind: "inspect", re: /상태[가는]? ?불량/ },
  { key: "debt", label: "떠안을 빚이나 권리", kind: "ask", re: /저당|가압류|유치권|(채무|권리)[^\n]{0,4}인수/, not: NONE },
  { key: "battery", label: "배터리 방전·교체", kind: "price", re: /(배터리|밧데리)[^\n]{0,10}(방전|교체|교환|충전 ?필요|불량|저하)|방전/, cost: man(8, 28), source: { name: "배터리 교체비(공임나라~서비스센터)", date: "2026-03-01", url: "https://carsize.co.kr/car-battery-replacement-cost-korea-2026/" } },
  { key: "generator", label: "발전기(제너레이터) 수리", kind: "price", re: /제너레이터|제네레이터|알터네이터/, cost: man(23, 58), source: { name: "제너레이터 교체비(국산 소형~SUV)", date: "2026-04-19", url: "https://tmautostory.com/%EC%A0%9C%EB%84%88%EB%A0%88%EC%9D%B4%ED%84%B0-%EA%B3%A0%EC%9E%A5-%EC%A6%9D%EC%83%81-%ED%98%84%EC%83%81-%EB%8C%80%EC%B2%98-%EB%B0%A9%EB%B2%95/" } },
  { key: "tire", label: "타이어 4개 교체", kind: "price", re: /타이어 ?(4 ?(본|개|짝)|전체|모두)[^\n]{0,8}(교환|교체|마모)/, not: NONE, cost: man(40, 100), source: { name: "소모품 교체비(타이어 4개, 공임 포함)", date: "2026-05-19", url: "https://iminapp.kr/blog/tire-replacement-cycle-and-cost" } },
  // 한 짝 값은 믿을 출처를 찾지 못했다(4개 값을 넷으로 나누지 않는다). 몇 개인지도 공고만으로는 모른다
  { key: "tire1", label: "타이어 교체(개수 확인)", kind: "ask", re: /타이어[^\n]{0,10}(교환|교체|마모|내려앉|파손)/, not: NONE },
  { key: "glass", label: "앞유리 교체", kind: "price", re: /(전면|앞) ?유리[^\n]{0,8}(파손|깨|금|교체|교환)/, cost: man(13, 65), source: DAEJEON("앞유리 교체비, 경차~중형 SUV", "2026-09-02", "대전-앞유리-교체-평균-비용소요시간-정리-순정-vs-사제") },
  { key: "window", label: "창문 작동 수리", kind: "price", re: /(유리창|창문|윈도우)[^\n]{0,10}(불량|불능|고장)/, cost: man(5, 35), source: DAEJEON("창문 수리비, 국산차", "2026-10-05", "자동차-창문-안열림-원인별-해결-방법-총정리") },
  { key: "aircon", label: "에어컨 수리", kind: "price", re: /에어컨[^\n]{0,12}(불량|불능|고장|수리|충전)/, cost: man(4, 130), source: DAEJEON("에어컨 수리비, 가스 충전~압축기 신품", "2026-10-05", "대전-자양동-자동차-에어컨-수리-비용-얼마나-들까-작업별-실제-견적-정리") },
  { key: "bumper", label: "범퍼 교체(1개)", kind: "price", re: /범퍼[^\n]{0,8}(파손|교체|교환|깨)/, cost: man(35, 75), source: DAEJEON("범퍼 교체비, 도색 포함", "2026-08-28", "용두동-범퍼-수리-평균-비용소요시간-정리-판금도색교체-비교") },
  { key: "navi", label: "내비게이션 고장", kind: "option", re: /(내비|네비|네이게)[^\n]{0,20}(수리|불능|불량|고장)/ },
  { key: "door", label: "문 여닫기 고장", kind: "ask", re: /(도어|뒷문|앞문|문짝)[^\n]{0,16}(불량|불능|고장|안 ?열)/ },
  { key: "leak", label: "오일·냉각수 샘", kind: "ask", re: /누유|누수/, not: NONE },
  { key: "rust", label: "부식", kind: "ask", re: /부식/, not: NONE },
  { key: "paint", label: "기관 표시 제거·도색", kind: "ask", re: /(도색|도안|이미지|CIP?|표식|표장|상징|래핑|로고|문구)[^\n]{0,24}(제거|지워|도색|보이지 ?않|변경)/, not: /완료 ?상태|제거 ?흔적|제거 ?완료/ },
  { key: "damage", label: "파손·손상", kind: "ask", re: /파손|손상[이은]? ?(많|있|심)|찌그러|깨[짐져]|튀어나/, not: NONE },
  { key: "scratch", label: "긁힘·외관 흠", kind: "option", re: /스크(래|레)치|기스|긁힘|찍[힘히]|까짐|외관 ?불량/, not: /찍힘 ?상태 ?및/ },
  { key: "repair", label: "공고가 '수리 필요'라고 적음", kind: "ask", re: /수리[가를]? ?(필요|필수|요함|견적서)|수리를 ?요/, not: /없|: ?무|불필요|수 ?있|부위|부분은/ },
];

const linesOf = (d?: CarDetail) => [...new Set([d?.cautions, d?.etc, d?.terms].flatMap((t) => t?.split("\n") ?? []))].map((s) => s.trim()).filter(Boolean)
  .filter((s, i, all) => !/수리[를]? ?완료/.test(s) && !/수리[를]? ?완료/.test(all[i + 1] ?? "")); // "범퍼 교환 등" 다음 줄이 "수리 완료"면 이미 고친 것이다
// "사항을 확인하라"고 늘어놓은 안내문은 그 차의 상태가 아니다
const LIST_NOTICE = /종합적인 사항|사고이력 유무\)|상태점검/;
const parts = (line: string) => line.replace(/\([^()]*[측석]\)/g, "").split(/[,;()]|\. | 및 (?=\S*(배터리|밧데리|에어컨|차량))/).map((s) => (s ?? "").trim()).filter(Boolean);

const FOREIGN = new Set(["벤츠", "BMW", "아우디", "폭스바겐", "토요타", "렉서스", "혼다", "볼보", "테슬라", "포드"]);
type Car = Pick<Listing, "name" | "category" | "group" | "special">;
// 압류재산은 차종 칸이 거의 '기타차량'이라 그랜저도 포터도 섞여 있다: 화물·승합이라는 표시가 없으면 승용으로 본다(취득세가 높은 쪽)
const passenger = (l: Car) => !/화물|승합|버스|특수|소방|덤프|트레일러/.test(`${l.category} ${l.name}`) && !/^(포터|봉고|마이티|메가트럭|라보|카운티|유니버스|에어로|그린시티|코란도스포츠|렉스턴스포츠|액티언스포츠)/.test(l.group ?? "");
// 미리 채우는 금액은 국산 승용차·SUV 값이다. 수입차·승합·화물에는 맞지 않아 비워 둔다
export const priced = (l: Car) => {
  const maker = normalizeMaker(l.name);
  return passenger(l) && !l.special && (l.group !== null || (maker !== null && !FOREIGN.has(maker)));
};

export function findings(l: Car, d?: CarDetail): Finding[] {
  const found = new Map<string, Finding>(), ok = priced(l);
  for (const line of linesOf(d)) {
    if (LIST_NOTICE.test(line)) continue;
    for (const part of parts(line)) for (let rest = part, i = 0; i < RULES.length; i++) {
      const r = RULES[i];
      if (!r.re.test(rest) || r.not?.test(rest)) continue;
      rest = rest.replace(r.re, " ");
      const had = found.get(r.key);
      if (had) { if (!had.lines.includes(line)) had.lines.push(line); continue; }
      const both = r.key === "bumper" && /전\/?후|앞뒤|앞·뒤/.test(part) ? 2 : 1;
      found.set(r.key, {
        key: r.key, label: both === 2 ? "앞뒤 범퍼 교체(2개)" : r.label, kind: r.kind === "price" && !ok ? "ask" : r.kind, lines: [line],
        cost: r.cost && ok ? { low: r.cost.low * both, high: r.cost.high * both } : null, ...(r.source && ok && { source: r.source }),
      });
    }
  }
  // 도색비를 공고가 직접 적은 경우(예: "통상 1~2백만원 소요")는 그 금액을 쓴다
  const paint = found.get("paint"), said = linesOf(d).find((s) => /도색비용/.test(s)), m = said && /(\d+) ?~ ?(\d+) ?백만 ?원/.exec(said);
  if (paint && said && m) Object.assign(paint, { kind: "price", cost: man(Number(m[1]) * 100, Number(m[2]) * 100), source: { name: "공고에 적힌 금액", date: "공고 글" }, lines: [said, ...paint.lines] });
  // 다른 고장이 잡힌 줄의 '수리 필요'는 같은 고장을 두 번 세는 것이라 뺀다
  const rep = found.get("repair");
  if (rep) {
    rep.lines = rep.lines.filter((s) => ![...found.values()].some((f) => f !== rep && f.lines.includes(s)));
    if (!rep.lines.length) found.delete("repair");
  }
  const order: Kind[] = ["inspect", "ask", "price", "option"];
  return [...found.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

export type Fact = { label: string; value: string | null; line: string | null }; // value null = 자료에 안 적혀 있음

export function facts(l: Listing, d?: CarDetail): Fact[] {
  const ls = linesOf(d).filter((s) => !LIST_NOTICE.test(s)), pick = (re: RegExp, not?: RegExp) => ls.find((s) => re.test(s) && !not?.test(s)) ?? null;
  const fact = (label: string, ...tries: [string, string | null][]): Fact => {
    const hit = tries.find(([, line]) => line !== null);
    return { label, value: hit?.[0] ?? null, line: hit?.[1] ?? null };
  };
  const broken = findings(l, d);
  const start = pick(RULES[0].re);
  return [
    { label: "연식", value: l.year ? `${l.year}년식` : null, line: null },
    { label: "주행거리", value: l.km !== null ? km(l.km) : null, line: pick(/주행거리[^\n]*(다를|차이|초기화)|계기판 ?교체/) },
    { label: "연료", value: l.fuel ?? null, line: null },
    fact("사고",
      ["있다고 적힘", pick(/피해[^\n]{0,8}: ?\d+ ?회|피해[^\n]{0,6}\d+ ?회|사고 ?\d+ ?회|사고 ?이력 ?있|사고이력이 조회|사고 ?흔적|사고: ?부딪|사고이력: ?\d/)],
      ["없다고 적힘", pick(/무사고|사고 ?(이력|유무)?[은이]? ?:? ?(없음|무(?![가-힣]))|사고 ?없이/)],
      ["알 수 없다고 적힘", pick(/사고[^\n]{0,14}알 수 없/)]),
    { label: "고장·흠", value: broken.length ? broken.map((f) => f.label).join(", ") : null, line: broken[0]?.lines[0] ?? null },
    fact("시동",
      [start && /수 ?있/.test(start) ? "안 걸릴 수 있다고 적힘" : "안 걸린다고 적힘", start],
      ["움직인다고 적힘", pick(/현재 운행 ?중|운행이? ?가능|견인차량 ?필요 ?여부 ?: ?불필요/, /서류|명의|이전|납부|완납/)]),
    { ...fact("보관", ["오래 세워 둠", pick(/장기[^\n]{0,8}(미운행|미사용|보관|운행 ?안|사용하지|정차)/)], ["보관 장소 적힘", pick(/보관 ?(장소는|장소 ?:|중)|주차장/, /사고 등|귀속/)]) },
  ];
}

// 계산할 수 없는 물건: 한 대를 온전히 사서 타는 경우가 아니다
export function blockReason(l: Listing, d?: CarDetail): string | null {
  if (l.scrap || (d && scrapLine(d)) || l.name.includes("폐차")) return "폐차하는 조건으로 파는 차라, 사서 탈 수 없습니다.";
  if (LOT_OR_SCRAP.test(l.name)) return "여러 대를 묶어 파는 물건이라, 한 대 값으로 따질 수 없습니다.";
  if (linesOf(d).some((s) => /\d+ ?분의 ?\d+ ?지분/.test(s))) return "차의 지분만 파는 물건이라, 차 한 대 값으로 따질 수 없습니다.";
  return null;
}

// 경차는 모델로 본다: 온비드의 차종 칸은 '소형차', '전기차'로 적힌 경차가 있다
const LIGHT = /^(모닝|레이|스파크|마티즈|캐스퍼|다마스|라보)( 전기)?$/;
export const taxRate = (l: Car) => (LIGHT.test(l.group ?? "") || /경차|경형/.test(l.name) ? 0.04 : passenger(l) ? 0.07 : 0.05);

// ── 계산 ────────────────────────────────────────────────────

export type Input = {
  block: string | null;
  repairs: Pick<Finding, "label" | "kind" | "cost">[]; // 사용자가 고친 값까지 반영된 것
  retail: number[]; // 사용자가 소매 사이트에서 본 값(원)
  taxRate: number; transfer: number; tow: Range; other: number; margin: number;
  minBid: number | null; predicted: number | null;
};
export type Verdict = "bid" | "retail" | "unknown";
export type Result = {
  verdict: Verdict; why: string;
  max: Range | null;    // 최대 입찰가. low = 소매가 가장 낮고 비용이 가장 많이 드는 경우
  target: number | null; // 낙찰받으려면 내야 할 것으로 보는 값: 예상 낙찰가와 최저입찰가 중 큰 쪽
  need: Range | null;   // target에 샀을 때 본전이 되는 소매가
  repair: Range | null;
  room: { target: Range | null; min: Range | null } | null; // 그 값에 샀을 때 소매보다 이득이려면 넘지 말아야 할 수리비. 수리비를 몰라도 말할 수 있다
  known: Range | null; // 모르는 항목이 남았을 때, 알려진 수리비만 뺀 값. 최대 입찰가가 아니다
};
export const VERDICT = { bid: "입찰해 볼 만함", retail: "소매로 사는 게 나음", unknown: "정보 부족" } as const;

// 소매로 살 때 드는 돈: 소매로 사도 취득세와 이전등록비는 낸다. 실제로 드는 돈끼리 견주고, 보증이 없는 몫은 여유 금액 칸에 맡긴다
export const retailCost = (i: Pick<Input, "taxRate" | "transfer">, price: number): number => price * (1 + i.taxRate) + i.transfer;

// 최대 입찰가 = (소매로 살 때 드는 돈 − 수리비 − 이전비 − 탁송비 − 그 밖의 비용 − 여유 금액) ÷ (1 + 취득세율)
// 취득세는 낙찰가에 붙어, 빼는 대신 나눈다: 입찰가 + 입찰가 × 세율 + 나머지 비용 = 소매로 살 때 드는 돈. 1만원 아래는 버린다.
export function judge(i: Input): Result {
  const waiting = i.repairs.filter((r) => r.cost === null && r.kind !== "option");
  const sum = i.repairs.reduce((s, r) => ({ low: s.low + (r.cost?.low ?? 0), high: s.high + (r.cost?.high ?? 0) }), { low: 0, high: 0 });
  const repair = waiting.length ? null : sum, target = i.predicted === null ? null : Math.max(i.predicted, i.minBid ?? 0);
  const side = { low: i.tow.low + i.transfer + i.other + i.margin, high: i.tow.high + i.transfer + i.other + i.margin }, tax = 1 + i.taxRate;
  const priceFor = (cost: number) => (cost - i.transfer) / tax; // retailCost를 거꾸로: 이 돈이 드는 소매가
  const need = repair && target !== null && !i.block ? { low: priceFor(target * tax + repair.low + side.low), high: priceFor(target * tax + repair.high + side.high) } : null;
  const floor = (n: number) => Math.floor(Math.round(n) / 10_000) * 10_000;
  const retail = i.retail.length && !i.block ? { low: retailCost(i, Math.min(...i.retail)), high: retailCost(i, Math.max(...i.retail)) } : null;
  const left = (bid: number | null) => (retail && bid !== null ? { low: floor(retail.low - bid * tax - side.high), high: floor(retail.high - bid * tax - side.low) } : null);
  const room = retail && { target: left(target), min: left(i.minBid) };
  const cap = retail && { low: floor((retail.low - sum.high - side.high) / tax), high: floor((retail.high - sum.low - side.low) / tax) };
  // 고칠 곳을 못 찾은 것은 이상이 없는 것이 아니다: 계산한 답에는 늘 그 말을 붙인다
  const out = (verdict: Verdict, why: string, x: Partial<Result> = {}): Result => ({ verdict, why: x.max && !i.repairs.length ? `${why} 공고에 고칠 곳이 적혀 있지 않아 수리비는 0원으로 봤습니다.` : why, max: null, known: null, target, need, repair, room, ...x });

  if (i.block) return out("unknown", i.block);
  const inspect = waiting.filter((r) => r.kind === "inspect"), names = (rs: typeof waiting) => rs.map((r) => r.label).join(", ");
  if (inspect.length) return out("unknown", `점검 전에는 입찰 판단을 하지 않습니다: ${names(inspect)}.`);
  if (!cap) return out("unknown", "엔카에서 비슷한 차 가격을 보고 넣어 주세요.");
  // 모르는 수리비는 이 값을 낮추기만 한다: 이미 소매가 나으면 견적이 없어도 그렇게 말할 수 있다
  const x = waiting.length ? { known: cap } : { max: cap }, name = waiting.length ? "알려진 수리비만 뺀 값" : "최대 입찰가";
  if (cap.high <= 0) return out("retail", "수리비와 비용만으로도 소매로 살 때 드는 돈보다 큽니다.", x);
  if (i.minBid !== null && i.minBid > cap.high) return out("retail", `최저입찰가 ${won(i.minBid)}이 ${name} ${won(cap.high)}보다 높습니다.`, x);
  if (target !== null && target > cap.high) return out("retail", `예상 낙찰가 ${won(target)}이 ${name} ${won(cap.high)}보다 높습니다. 그 안에서는 낙찰되기 어렵습니다. 다만 예상가가 실제보다 크게 높았던 차도 있습니다.`, x);
  if (waiting.length) return out("unknown", `견적이 필요한 곳이 있습니다: ${names(waiting)}. 견적을 넣으면 최대 입찰가가 나옵니다.`, x);
  if (target === null) return out("unknown", "예상 낙찰가가 없어 낙찰받을 수 있는 값인지는 말할 수 없습니다. 최대 입찰가만 참고하세요.", x);
  if (target <= cap.low) return out("bid", `비용이 많이 들어도 ${won(cap.low)}까지 적을 수 있고, 예상 낙찰가는 ${won(target)}입니다.`, x);
  return out("unknown", `예상 낙찰가 ${won(target)}이 최대 입찰가 범위 안에 있어, 수리비와 소매가에 따라 갈립니다. 차를 보고 범위를 좁히세요.`, x);
}

// "이 값에 사면 수리비가 얼마를 넘지 않아야 하나". 비용이 많이 드는 쪽(low)을 앞세운다
export const roomText = (bid: number, r: Range, called: string): string =>
  r.high <= 0 ? `${called} ${won(bid)}에 사면, 수리비가 들지 않아도 소매보다 이득이 없습니다.`
    : r.low <= 0 ? `${called} ${won(bid)}에 사면, 비용이 적게 드는 경우에만 이득입니다. 그때도 수리비가 ${won(r.high)}을 넘지 않아야 합니다.`
    : `${called} ${won(bid)}에 사면, 수리비가 ${won(r.low)}을 넘지 않아야 소매보다 이득입니다.`;
export const rooms = (i: Input, r: Result): string[] => {
  const t = r.target !== null && r.room?.target ? roomText(r.target, r.room.target, i.predicted !== null && r.target === i.predicted ? "예상 낙찰가" : "최저입찰가") : null;
  const m = i.minBid !== null && r.room?.min && r.target !== i.minBid ? roomText(i.minBid, r.room.min, "최저입찰가") : null;
  return [t, m].filter((s): s is string => s !== null);
};

// 화면에 접어 두는 '세금과 부대비용' 합계: 예상 낙찰가(없으면 최저입찰가)에 샀을 때. 여유 금액은 쓰는 돈이 아니라 뺀다
export const sideCosts = (i: Input, r: Result): { bid: number; total: Range } | null => {
  const bid = r.target ?? i.minBid;
  return bid === null ? null : { bid, total: { low: bid * i.taxRate + i.transfer + i.tow.low + i.other, high: bid * i.taxRate + i.transfer + i.tow.high + i.other } };
};

// 결론 옆에 붙이는 '그래서 뭘 하면 되나'. 결론과 계산은 바꾸지 않는다
export function nextStep(i: Input, r: Result): string | null {
  const waiting = i.repairs.filter((x) => x.cost === null && x.kind !== "option");
  if (i.block) return "이 차 대신 다른 차를 고르세요.";
  if (waiting.some((x) => x.kind === "inspect")) return "보관 장소에 정비사와 함께 가서 보고, 받은 견적을 ‘점검 먼저’ 칸에 넣으세요.";
  if (!i.retail.length) return null;
  if (r.verdict === "retail") return "소매에서 찾거나, 다른 공매 차를 고르세요.";
  if (waiting.length) return "정비소에 공고 문장과 사진을 보여 주고, 들은 값을 ‘예상 수리비’ 칸에 넣으세요.";
  if (r.verdict === "bid") return "온비드 공고문을 읽고, 차를 직접 본 뒤에 정하세요.";
  return r.target === null ? "‘차 자세히 보기’의 비슷한 낙찰 사례를 보고 정하세요." : "차를 보고 수리비 범위를 좁히거나, 본 가격을 더 넣으세요.";
}

// ── 화면의 칸 ─────────────────────────────────────────────

// 칸은 만원 단위 글자. 빈칸·잘못된 값은 null
export const toWon = (s: string): number | null => { const n = Number(s.replace(/,/g, "")); return s.trim() === "" || !Number.isFinite(n) || n < 0 ? null : Math.round(n * 10_000); };
export type Pair = { low: string; high: string };
// 한 칸만 채우면 그 값 하나로 본다. 거꾸로 넣어도 작은 쪽을 낮음으로 쓴다
export const toRange = (p: Pair): Range | null => {
  const a = toWon(p.low), b = toWon(p.high), x = a ?? b, y = b ?? a;
  return x === null || y === null ? null : { low: Math.min(x, y), high: Math.max(x, y) };
};
const toMan = (n: number) => String(n / 10_000), NO: Pair = { low: "", high: "" };
export type Form = { retail: string[]; costs: Record<string, Pair>; quote: Pair; extra: Pair; tax: string; transfer: string; tow: Pair; other: string; margin: string };

// 기본값 위에 기억해 둔 값을 얹는다. 기기에 남은 값은 믿지 않고 모양을 본다(옛 판이 남긴 것, 손으로 고친 것)
export function formOf(l: Listing, found: Finding[], saved: Partial<Form> = {}): Form {
  const str = (v: unknown, or: string) => (typeof v === "string" ? v.slice(0, 20) : or);
  const pair = (v: unknown, or: Pair): Pair => { const p = (v ?? {}) as Partial<Pair>; return { low: str(p.low, or.low), high: str(p.high, or.high) }; };
  return {
    retail: [0, 1, 2].map((i) => str(Array.isArray(saved.retail) ? saved.retail[i] : "", "")),
    costs: Object.fromEntries(found.map((f) => [f.key, pair(saved.costs?.[f.key], f.cost ? { low: toMan(f.cost.low), high: toMan(f.cost.high) } : NO)])),
    quote: pair(saved.quote, NO), extra: pair(saved.extra, NO), tow: pair(saved.tow, { low: "2.5", high: "20" }),
    tax: str(saved.tax, String(Math.round(taxRate(l) * 100))), transfer: str(saved.transfer, "3"), other: str(saved.other, ""), margin: str(saved.margin, ""),
  };
}

export function inputOf(l: Listing, d: CarDetail | undefined, found: Finding[], form: Form, predicted: number | null): Input {
  const inspect = found.filter((f) => f.kind === "inspect"), rest = found.filter((f) => f.kind !== "inspect");
  const inspected = toRange(form.quote), more = toRange(form.extra), taxPct = Number(form.tax);
  return {
    block: blockReason(l, d),
    repairs: [
      ...(inspect.length && inspected ? [{ label: "점검 견적", kind: "inspect" as const, cost: inspected }] : inspect.map((f) => ({ label: f.label, kind: f.kind, cost: null }))),
      ...rest.map((f) => ({ label: f.label, kind: f.kind, cost: toRange(form.costs[f.key]) })),
      ...(more ? [{ label: "직접 넣은 수리비", kind: "price" as const, cost: more }] : []),
    ],
    retail: form.retail.map(toWon).filter((n): n is number => n !== null && n > 0),
    taxRate: form.tax.trim() !== "" && taxPct >= 0 && taxPct < 100 ? taxPct / 100 : taxRate(l),
    transfer: toWon(form.transfer) ?? 0, tow: toRange(form.tow) ?? { low: 0, high: 0 }, other: toWon(form.other) ?? 0, margin: toWon(form.margin) ?? 0, minBid: l.minBid, predicted,
  };
}

// ── 대화: 정해진 질문만 규칙으로 알아듣는다 ───────────────────────

export const QUESTIONS = ["얼마까지 써도 돼?", "수리비 얼마야?", "엔카가 나아?", "얼마에 낙찰될까?", "세금이랑 탁송비는?", "조심할 건 뭐야?"] as const;
export type Context = { input: Input; result: Result; bias: string | null; facts: Fact[] };

const span = (r: Range) => (won(Math.max(0, r.low)) === won(Math.max(0, r.high)) ? won(Math.max(0, r.low)) : `${won(Math.max(0, r.low))}~${won(Math.max(0, r.high))}`);
export { span };

type Intent = "max" | "repair" | "retail" | "price" | "cost" | "risk";
// 위에서부터 본다. "수리비 감안하면 얼마까지"는 수리비가 아니라 최대 입찰가를 묻는 말이다
const INTENTS: [Intent, RegExp][] = [
  ["retail", /엔카|케이카|K카|소매|매장|(사는|사)[^?]{0,8}(나아|나을|낫)|어디서 ?사/i],
  ["max", /얼마까지|상한|최대|한도|(얼마|몇)[^?]{0,6}(써|쓰|적|입찰해|불러)|(살|입찰할|입찰해도|사도)[^?]{0,4}(만|돼|되|될|할까)|메리트/],
  ["repair", /수리|고치|고쳐|정비/],
  ["cost", /세금|취득세|이전|탁송|보관료|부대|비용/],
  ["price", /낙찰|예상|팔릴/],
  ["risk", /조심|주의|위험|보증|환불|사고|시동|상태|고장/],
];
export const intentOf = (q: string): Intent | null => (/수리비[^?]{0,6}(나와|나올|들어|들까)/.test(q) ? "repair" : INTENTS.find(([, re]) => re.test(q))?.[0] ?? null);

export function answer(q: string, { input: i, result: r, bias, facts: fs }: Context): string[] {
  const intent = intentOf(q);
  if (!intent) return ["그 질문은 모릅니다. 정해진 질문만 알아듣습니다.", `이렇게 물어보세요: ${QUESTIONS.join(" / ")}`];
  if (i.block && intent !== "risk") return [i.block, "그래서 최대 입찰가를 계산하지 않습니다."];
  const needs = r.need && r.target !== null ? `${won(r.target)}에 낙찰받으면, 같은 차의 소매가가 ${span(r.need)}은 돼야 본전입니다${i.margin ? `(여유 ${won(i.margin)} 포함)` : ""}.` : null;
  const say: Record<Intent, () => (string | null)[]> = {
    max: () => (r.known
      ? [...rooms(i, r), `알려진 수리비만 빼면 ${span(r.known)}입니다. 최대 입찰가가 아닙니다: 모르는 수리비만큼 더 낮춰야 합니다.`, r.why]
      : r.max
      ? [r.max.high <= 0 ? "적어 낼 수 있는 값이 없습니다. 수리비와 비용만으로도 소매로 살 때 드는 돈보다 큽니다." : `최대 ${span(r.max)}입니다. 안전하게 잡으면 ${won(Math.max(0, r.max.low))}까지입니다.${i.margin ? ` 여유 ${won(i.margin)}을 뺀 값입니다.` : ""}`, `판단: ${VERDICT[r.verdict]}. ${r.why}`]
      : [r.why, ...rooms(i, r), needs]),
    repair: () => [
      r.repair ? (i.repairs.length ? `${span(r.repair)}으로 봅니다. 차를 보기 전의 추정입니다.` : "공고 글에서 고칠 곳을 찾지 못했습니다. 이상이 없다는 뜻은 아니고, 0원으로 계산했습니다.") : "아직 모르는 항목이 있어 합계를 내지 않습니다.",
      ...rooms(i, r),
      ...i.repairs.map((x) => `· ${x.label}: ${x.cost ? span(x.cost) : x.kind === "inspect" ? "점검 먼저" : x.kind === "option" ? "값 없음(0원으로 계산)" : "견적이 필요함"}`),
    ],
    retail: () => (!r.max && r.verdict === "unknown"
      ? [r.why, ...rooms(i, r), needs]
      : [`${VERDICT[r.verdict]}. ${r.why}`, needs, `소매로 ${won(Math.min(...i.retail))}짜리를 사면 취득세와 이전등록비를 더해 ${won(retailCost(i, Math.min(...i.retail)))}이 듭니다. 공매로 살 때 드는 돈과 견준 결과입니다.`, "대신 매매업자에게 사면 성능점검 기록과 보증이 따르고, 공매는 현 상태 그대로 사며 환불이 없습니다."]),
    price: () => [r.target === null ? "예상 낙찰가를 내지 않은 차입니다. 최저입찰가부터 시작합니다." : `예상 낙찰가는 ${won(i.predicted)}입니다.${i.minBid !== null ? ` 최저입찰가는 ${won(i.minBid)}입니다.` : ""}`, r.target === null ? null : bias],
    cost: () => [
      `취득세는 낙찰가의 ${Math.round(i.taxRate * 100)}%${r.target !== null ? `라서, ${won(r.target)}에 낙찰받으면 ${won(r.target * i.taxRate)}입니다` : "입니다"}.`,
      `이전등록비 ${won(i.transfer)}, 탁송비 ${span(i.tow)}, 그 밖의 비용 ${won(i.other)}으로 계산했습니다. 공채와 보관료는 직접 넣어야 합니다.`,
    ],
    risk: () => [
      i.block,
      ...i.repairs.filter((x) => x.kind !== "option").map((x) => `· ${x.label}${x.kind === "inspect" ? ": 정비사와 함께 보고 견적을 받으세요" : ""}`),
      ...fs.filter((f) => f.value === null).map((f) => f.label).join(", ").split("\n").filter(Boolean).map((s) => `공고에 안 적힌 것: ${s}. 기관에 물어보거나 보관 장소에서 직접 보세요.`),
      "공매 차는 현 상태 그대로 넘기고 보증과 환불이 없습니다.",
      bias,
    ],
  };
  return say[intent]().filter((s): s is string => Boolean(s));
}

// 엔카에서 고를 조건. 검색 조건을 주소에 넣는 방법은 확인하지 못해, 첫 화면만 열고 조건은 글로 복사하게 한다. 가격은 가져오지 않는다
export const encarUrl = (l: Pick<Listing, "name">): string => {
  const maker = normalizeMaker(l.name);
  return maker && !FOREIGN.has(maker) ? "https://www.encar.com/dc/dc_carsearchlist.do?carType=kor" : "https://www.encar.com/";
};
