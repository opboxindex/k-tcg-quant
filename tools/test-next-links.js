#!/usr/bin/env node
"use strict";
// 페이지 위쪽 바로가기 칩(site-nav.nextLinksHtml) — 2026-12-29. 발매일 칩이 이미 나온 세트에 멈추지 않는지, 카드 페이지가 자기 세트로 이어지는지.
const assert = require("node:assert/strict");
const { nextRelease, nextLinksHtml } = require("./site-nav");

const sets = {
  "OP-90": { jpRelease: { date: "2026-11-21" }, enRelease: { date: "2026-11-20" } },
  "EB-90": { jpRelease: { date: "2027-01-30" }, enRelease: { date: "2027-01-29" } },
  "OP-91": { jpRelease: { date: "2027-02-27" }, enRelease: { date: "2027-03-05" } },
  "XX-01": {},
};
assert.equal(nextRelease(sets, "2026-12-28"), "EB-90", "나온 세트는 건너뛴다");
assert.equal(nextRelease(sets, "2027-01-30"), "EB-90", "발매 당일까지는 그 세트");
assert.equal(nextRelease(sets, "2027-03-01"), "OP-91", "일본판만 나온 세트는 영문판 발매까지 남는다");
assert.equal(nextRelease(sets, "2027-04-01"), null, "예정이 없으면 칩도 없다");

const card = nextLinksHtml(false, "cards/x.html", "op-04");
assert.match(card, /href="\/sets\/op-04\.html"/);
assert.match(card, /href="\/sets\/op-04-card-list\.html"/);
assert.doesNotMatch(card, /release date/);
assert.doesNotMatch(nextLinksHtml(false, "price-drops.html"), /href="\/price-drops\.html"/, "자기 자신은 뺀다");
console.log(JSON.stringify({ test: "NEXT_LINKS_OK" }));
