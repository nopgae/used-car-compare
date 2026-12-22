import { expect, test } from "vitest";
import { maskPeople, stateLines, toDetail, warnings, type CarDetail } from "./detail";

const d = (etc: string | null, x: Partial<CarDetail> = {}): CarDetail => ({ etc, terms: null, cautions: null, appraisals: [], ...x });

// 이름·번호는 모두 지어낸 것, 문장 모양은 실제 공고에서 본 것
test("maskPeople hides names, phones and emails in the shapes notices use", () => {
  const cases: [string, string][] = [
    ["실사담당자 : 김가나 주임 (010-0000-0000)", "실사담당자 : [이름] 주임 ([전화번호])"],
    ["담당자 : 박 가 나 010-0000-0000", "담당자 : [이름] [전화번호]"],
    ["(담당자 및 연락처 : 가상시청 재산관리과 차량지원팀 이가나 031-000-0000)", "(담당자 및 연락처 : 가상시청 재산관리과 차량지원팀 [이름] [전화번호])"],
    ["재무과 최가나 주무관(041-000-0000)로 문의", "재무과 [이름] 주무관([전화번호])로 문의"],
    ["재무조달부 정가나 대리(T. 031-000-0000)", "재무조달부 [이름] 대리(T. [전화번호])"],
    ["- 담당자 : 미래차량센터 한가나(☎042-000-0000)", "- 담당자 : 미래차량센터 [이름](☎[전화번호])"],
    ["문의: 01000000000, 042)000-0000, 1588-0000, a.b@korea.kr", "문의: [전화번호], [전화번호], [전화번호], [이메일]"],
  ];
  for (const [raw, masked] of cases) expect(maskPeople(raw)).toBe(masked);
});

test("maskPeople keeps plates, dates, prices, departments and ordinary words", () => {
  for (const s of [
    "차량번호 : 000가0000, 00나0000", "2026. 12. 23.(수) 16:00 ~ 17:00", "내차피해 1회(586,838원)", "담당자 전화번호는 공고문 참고",
    "담당자에게 사전신청", "성산소방서 차량 담당자 폐차과정 입회", "감정평가서 및 공고문 참조", "주행거리 : 116,860 km",
  ]) expect(maskPeople(s)).toBe(s);
  expect(maskPeople("광진구청 위생과 (02-000-0000)")).toBe("광진구청 위생과 ([전화번호])");
});

test("toDetail keeps the notice text and Onbid appraisal links only, without the appraiser's name", () => {
  const url = "https://www.onbid.co.kr/x?a=1";
  expect(toDetail({
    cltrEtcCont: "○ 관리상태 보통\r\n\r\n문의 010-0000-0000 ", icdlCdtnCont: " - ", pytnMtrsCont: null,
    apslEvlClgList: [{ apslEvlOrgNm: "가상감정", apslApprNm: "김가나", apslEvlYmd: "20261210", urlAdr: url }, { urlAdr: "javascript:alert(1)" }],
  })).toEqual({ etc: "○ 관리상태 보통\n문의 [전화번호]", terms: null, cautions: null, appraisals: [{ org: "가상감정", date: "2026-12-10", url }] });
  expect(toDetail({}).appraisals).toEqual([]);
});

test("warnings quotes the lines with conditions to check and ignores general disclaimers", () => {
  const k8 = "- 시동불능 상태로 감정서와 현황이 상이하오니 사전조사 후 입찰바람.";
  expect(warnings(d(null, { cautions: `${k8}\n- 차량은 15일 이내 인수` }))).toEqual([k8]);
  for (const s of ["저당채무 인수조건 매각입니다.", "폐차조건부 매각(자진말소)", "노후로 인한 엔진고장", "현재 시동이 걸리지 않으며", "침수 이력 1회", "차량 미사용으로 견인 권장"]) expect(warnings(d(s))).toEqual([s]);
  for (const s of ["입찰 전에 차량의 외관,작동,고장 등을 직접 확인", "시동 및 기본 작동 가능", "특수사고(전손·도난·침수) 및 보험사고이력 없음", "낙찰자는 구급차로서의 운행 불가", "견인비 및 주유비 매수자 부담"]) expect(warnings(d(s))).toEqual([]);
});

test("stateLines shows up to two original state lines, else the first line, and nothing for an empty notice", () => {
  expect(stateLines(d("가평소방서 매각 공고\n차량 상태를 직접 확인 바랍니다\n- 외관불량\n- 하부 부식 있음\n- 앞유리 파손"))).toEqual(["- 외관불량", "- 하부 부식 있음"]);
  expect(stateLines(d("공고문 참조\n둘째 줄"))).toEqual(["공고문 참조"]);
  expect(stateLines(d("※차량 상태※\n사고무"))).toEqual(["사고무"]);
  expect(stateLines(d("폐차조건부 매각입니다."))).toEqual([]);
  expect(stateLines(d(null))).toEqual([]);
});
