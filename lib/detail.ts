// 온비드 차량 물건상세(getCarDtlInf2)의 공고 글: 저장 전에 사람 이름·연락처 가리기, 화면에 보일 줄 고르기.
// 고르기만 하고 문장은 고치지 않는다. 차량 번호는 가리지 않는다.
export type Appraisal = { org: string | null; date: string | null; url: string };
export type CarDetail = { etc: string | null; terms: string | null; cautions: string | null; appraisals: Appraisal[] };

const SURNAME = "김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예경봉사부가복태목형피두감음빈동온호범좌팽승간상시갈단견당";
const NAME = `(?:(?:남궁|황보|제갈|선우|독고|사공|서문)[가-힣]{1,2}|[${SURNAME}] [가-힣] [가-힣]|[${SURNAME}][가-힣*○]{1,2})(?![가-힣])`;
// 성씨로 시작하지만 이름이 아닌 말. 여기 없는 말이 가려지는 것은 괜찮고(부서 이름 등), 이름이 새는 쪽을 막는다
const NOT_NAME = /^(문의|문의처|연락|연락처|전화|유선|안내|차량|현장|계약|공매|방문|장소|정부|지역|이전|신청|기관|소방|공고|주소|성명|직원|사전|이메일|또는|상태)$/;
const TITLE = "주무관|주임|팀장|과장|계장|대리|차장|부장|국장|소장|실장|센터장|사원|반장|변호사|법무사|경위|경사|경장|소방[위장교사]";
const mask = (m: string, name: string) => (NOT_NAME.test(name) || new RegExp(`^(?:${TITLE})$|[과팀]$`).test(name) ? m : m.replace(name, "[이름]"));

export function maskPeople(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[이메일]")
    .replace(/(?<!\d)0\d{1,2}[-.)\s]{1,3}\d{3,4}[-.\s]{1,3}\d{4}(?!\d)|(?<!\d)01[016789]\d{7,8}(?!\d)|(?<!\d)1[568]\d{2}-\d{4}(?!\d)/g, "[전화번호]")
    .replace(new RegExp(`(?<![가-힣])(${NAME})(?=\\s*(?:${TITLE})(?:님)?(?![가-힣]))`, "g"), mask)
    .replace(new RegExp(`(?:담당자?|성명|예금주|관재인|대표자?)\\s*[:：]?\\s*(${NAME})`, "g"), mask)
    .replace(new RegExp(`(?<![가-힣])(${NAME})(?=[\\s(,/:☎☏]*(?:T\\.?|Tel\\.?|전화|연락처)?[\\s:.☎☏)]*\\[전화번호\\])`, "gi"), mask);
}

const clean = (v: unknown) => {
  const s = typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{2,}/g, "\n").trim() : "";
  return /[가-힣A-Za-z0-9]/.test(s) ? maskPeople(s) : null;
};

// 상세 API 한 건 → 저장할 모양. 감정인 이름(apslApprNm)은 담지 않고, 링크는 온비드 주소만 받는다.
export function toDetail(it: Record<string, unknown>): CarDetail {
  const list = Array.isArray(it.apslEvlClgList) ? (it.apslEvlClgList as Record<string, unknown>[]) : [];
  return {
    etc: clean(it.cltrEtcCont), terms: clean(it.icdlCdtnCont), cautions: clean(it.pytnMtrsCont),
    appraisals: list.filter((a) => String(a.urlAdr ?? "").startsWith("https://www.onbid.co.kr/")).map((a) => ({
      org: clean(a.apslEvlOrgNm), date: /^\d{8}$/.test(String(a.apslEvlYmd)) ? String(a.apslEvlYmd).replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3") : null, url: String(a.urlAdr),
    })),
  };
}

// 폐차해야 하는 매각인지. 폐차 값으로 팔리므로 예상가를 내지 않는다(docs/adr/0017). 화면·MCP·채점이 모두 이 규칙 하나를 쓴다.
// '폐차 가능', '조기폐차 지원 대상', '일반폐차 설명서'처럼 폐차라는 말만 있는 줄은 조건이 아니다.
// shortcut: 정해 둔 표현만 찾는다. 새 표현이나 첨부 공고문에만 있는 조건은 놓친다. 놓친 차가 나오면 detail.test.ts에 문장을 더하고 고칠 것.
const SCRAP = [
  /폐차 ?(매각 ?)?조건(?!(부 ?매각|부)?[이은가]? ?(아니|아님|아닌|없))/, /(?<!조기 ?)폐차 ?(필수|대상 ?차)(?!량?[이은가]? ?(아니|아님|아닌|서류))/,
  /반드시 ?폐차(?!업|장| ?여부)/, /(폐차|해체 ?재활용)업[^\n]*(업체|업자|자) ?만(?![가-힣])/,
];
export const scrapLine = (d: CarDetail) => lines(d).find((l) => SCRAP.some((re) => re.test(l)));
export const isScrap = (name: string, d?: CarDetail) => name.includes("폐차") || (d !== undefined && scrapLine(d) !== undefined);

// 입찰 전에 꼭 볼 조건이 적힌 줄. 일반 안내문("고장 등 직접 확인 바람")은 걸리지 않게 조건 표현까지 맞춘다.
// shortcut: 정해 둔 표현만 찾는다. 새 표현은 놓치므로 화면은 '주의 조건 없음'이라고 말하지 않는다.
const WARN = [
  /시동[^\n]{0,8}(불능|불가|불량|안 ?걸|걸리지 ?않)/, /방전 ?상태|방전으로/, /엔진 ?고장|고장 ?코드|경고등 ?점등|고전압 ?배터리/,
  /저당|가압류|유치권|채무[^\n]{0,4}인수|권리[^\n]{0,4}인수/, /폐차[^\n]{0,3}(조건|대상|필수|처리)|폐차시 절단|해체재활용/,
  /침수|전손/, /(?<!구급차[^\n]{0,8})운행 ?(불가|불능)/, /견인 ?(요망|권장|필요)/, /주행거리[^\n]{0,4}초기화|계기판 교체/,
];
const NEGATED = /(침수|전손)[^\n]*(없|무$)/;
const STATE = /사고|수리|고장|불량|부식|파손|손상|방전|누유|누수|스크래치|스크레치|긁힘|찢어|관리 ?상태|차량 ?상태|교체|교환/;
const BOILERPLATE = /바랍|바람|책임|요망|하여야|해야|확인|참고|참조|없습니다|않으|부담|개인적으로/;

const HEADING = /^[^가-힣]*(차량 ?상태|수리 ?필요 ?부위)[^가-힣]*$/; // 내용 없는 소제목

const lines = (d: CarDetail) => [...new Set([d.cautions, d.etc, d.terms].flatMap((t) => t?.split("\n") ?? []))];

export const warnings = (d: CarDetail): string[] => {
  const all = lines(d), scrap = scrapLine(d), found = scrap ? [scrap] : [];
  for (const re of WARN) {
    if (scrap && re.test(scrap)) continue;
    const hit = all.find((l) => re.test(l) && !NEGATED.test(l));
    if (hit && !found.includes(hit)) found.push(hit);
  }
  return found;
};

// 카드에 짧게 보일 상태 글: 상태를 적은 줄 최대 2개, 없으면 글의 첫 줄. 주의 조건으로 이미 보인 줄은 뺀다.
export function stateLines(d: CarDetail): string[] {
  const warned = warnings(d), rest = lines(d).filter((l) => !warned.includes(l));
  const state = rest.filter((l) => STATE.test(l) && !BOILERPLATE.test(l) && !HEADING.test(l));
  return state.length ? state.slice(0, 2) : warned.length ? [] : rest.slice(0, 1);
}
