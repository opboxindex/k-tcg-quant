#!/usr/bin/env node
"use strict";
// 박스 8·13주 등락(boxChangeWeeks)과 하락 표 가드(DR1) 자체검증 — 2026-12-28.
//  ① 기준점은 목표일 이전 마지막 점, 28일 넘게 더 앞서면 null. ② 사실의 4주·값을 바꾸면 DR1 이 하락 표에서 잡는다.
// Run: node tools/test-box-trend.js  (tools/check.js 가 자동 실행)
const assert = require("node:assert");
const { boxChangeWeeks } = require("./market-data-normalizers");
const P = (d, median) => ({ d, median });
const cur = P("2026-12-28", 80);
assert.deepEqual(boxChangeWeeks([P("2026-10-26", 100), P("2026-11-02", 160), P("2026-11-09", 90)], cur, 8), { pct: -50, basis: "2026-11-02" });
assert.equal(boxChangeWeeks([P("2026-10-01", 100)], cur, 8), null);           // 목표일(11-02)보다 32일 앞 — "8주 전"이 아니다
assert.deepEqual(boxChangeWeeks([P("2026-10-05", 100)], cur, 8), { pct: -20, basis: "2026-10-05" });   // 28일 앞은 쓴다
assert.equal(boxChangeWeeks([P("2026-12-01", 100)], cur, 8), null);           // 8주 이력이 없다
assert.equal(boxChangeWeeks([P("2026-10-26", 100)], null, 8), null);

const lib = require("./guard/lib");
const F = JSON.parse(JSON.stringify(lib.facts()));
const r = F.boxTrend.rows.find((x) => x.w8);
r.usd += 7; r.w8.pct += 9; F.boxTrend.count.en.down += 1;
lib.useFacts(F);
require("./guard/pages-vs-facts").run();
const hits = [...lib.errors, ...lib.warnings].filter((m) => m.includes("/DR1"));
assert(hits.some((m) => m.includes(`${r.code} ${r.ed} 판매 중앙값`)), "바꾼 판매 중앙값을 DR1 이 못 잡았다");
assert(hits.some((m) => m.includes(`${r.code} ${r.ed} 8주`)), "바꾼 8주 등락을 DR1 이 못 잡았다");
assert(hits.some((m) => m.includes("en 하락 수")), "바꾼 하락 수를 DR1 이 못 잡았다");
console.log(JSON.stringify({ test: "OK", mutated: `${r.code} ${r.ed}` }));
