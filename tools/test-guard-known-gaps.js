#!/usr/bin/env node
// 가드 K1(known-gaps.json 오기재) 판정 회귀검사 — 2026-12-14 신설.
//
// 왜: 12/10 23:31Z~12/12 04:47Z collect-tcg 가 Guard 에서 19회 멈췄다. 12-06 팰월드 29/30 을 빈칸으로 등록해 둔 뒤 그날 끝난 경매
// 1건이 뒤늦게 읽혀 30/30 이 되자 K1 이 "등록을 빼야 한다"로 수집 커밋을 막았고, 커밋이 안 되니 같은 경매를 30시간 다시 읽었다
// (한도만 쓰고 정산 844행이 버려졌다 — 818행은 12/14 에 실패 실행 아티팩트에서 복구). 장부가 낡은 것은 수집을 버릴 이유가 아니다.
//
// 지키는 것: 이번 실행이 known-gaps.json 을 바꾸지 않았으면 낡은 등록은 경고, 바꿨으면 오류. 구조 오류는 언제나 오류.
// Run: node tools/test-guard-known-gaps.js
const { judgeKnownGaps } = require("./guard/collection");

const stale = "TCG 정산 일별 2026-12-06 — 이 계열 기준으로 비어 있지 않다(관측이 있거나 아직 회수 중) · 등록을 빼야 한다";
const noReason = "TCG 정산 일별 — 사유·확인일이 없다";
const badName = "TCG 정산 — 날 단위로 감사하는 계열 이름이 아니다(이름이 틀리면 아무것도 안 덮는다)";
const problems = [];
const expect = (ok, msg) => { if (!ok) problems.push(msg); };

const untouched = judgeKnownGaps([stale, noReason, badName], [stale], false);
expect(untouched.warnings.length === 1 && untouched.warnings[0].includes("2026-12-06"), "장부를 안 바꾼 실행에서 낡은 등록이 경고로 가지 않았다");
expect(untouched.errors.length === 2 && untouched.errors.every((e) => e.startsWith("K1: ")), "장부를 안 바꾼 실행에서 구조 오류(사유 없음·계열 이름)가 오류로 남지 않았다");
expect(!untouched.errors.some((e) => e.includes("2026-12-06")), "장부를 안 바꾼 실행에서 낡은 등록이 수집을 막는다 — 12/10~12/12 사고가 되살아난다");

const touched = judgeKnownGaps([stale, noReason], [stale], true);
expect(touched.errors.length === 2 && touched.warnings.length === 0, "장부를 바꾼 실행에서 낡은 등록이 오류가 아니다 — 틀린 등록이 그대로 올라간다");

const legacy = judgeKnownGaps([stale], undefined, false);   // 감사가 knownStale 을 안 준 경우(옛 출력) — 모르는 것은 막는 쪽
expect(legacy.errors.length === 1 && legacy.warnings.length === 0, "knownStale 이 없을 때 오류로 남지 않았다");

expect(judgeKnownGaps([], [], false).errors.length === 0, "오기재가 없는데 오류가 났다");

console.log(JSON.stringify({ test: problems.length ? "FAIL" : "OK", problems }));
process.exit(problems.length ? 1 : 0);
