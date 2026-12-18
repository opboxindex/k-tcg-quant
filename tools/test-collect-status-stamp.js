#!/usr/bin/env node
// collect-status 의 날짜 도장 나이 회귀검사 — 2026-12-18.
// 도장은 UTC 날짜인데 새 날짜의 첫 도장은 그날 첫 실행이 돌아야 찍힌다. 종전엔 UTC 자정(09:00 KST)이 지나자마자 나이 1 = "지연"으로
// 떠서, 몇 시간 전에 제때 돈 수집이 아침마다 지연으로 보였다(12-17·12-18 시장 스캔·TCG). stampBy(UTC 시) 전까지는 어제 도장이 제때다.
// 원장은 읽기만 한다 — 관문(--gate)에서도 돈다.
// Run: node tools/test-collect-status-stamp.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const TOOL = path.join(__dirname, "collect-status.js");
const rowAt = (now, key) => JSON.parse(execFileSync(process.execPath, [TOOL, "--json", "--now", now], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).rows.find((r) => r.key === key);
const plus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const latestFile = (dir) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().pop().slice(0, 10);
const hh = (h) => String(h).padStart(2, "0");
const expect = (key, now, state, age, why) => {
  const r = rowAt(now, key);
  assert.equal(r.state, state, `${key} @ ${now}: ${why} — 상태 ${r.state}, 나이 ${r.age}, 도장 ${r.last}`);
  assert.equal(r.age, age, `${key} @ ${now}: ${why} — 나이 ${r.age}`);
};

// 마지막 도장 날짜 U, stampBy 시 H. U 다음 날 H 시 직전까지는 정상, H 시부터 지연, 그 다음 날 H 시부터 늦음(자동 고장).
const marketDay = String(JSON.parse(fs.readFileSync(path.join(ROOT, "data", "auction-market.json"), "utf8")).updated).slice(0, 10);
const cases = [["op-market", marketDay, 12], ["tcg", latestFile("data/tcg-archive"), 4], ["op-auction", latestFile("data/auction-archive"), 3]];
for (const [key, U, H] of cases) {
  expect(key, `${plus(U, 1)}T${hh(H - 1)}:59:00Z`, "정상", 0, "새 UTC 날짜라도 그날 첫 도장 시각 전이면 어제 도장이 제때다");
  expect(key, `${plus(U, 1)}T${hh(H)}:00:00Z`, "지연", 1, "첫 도장 시각이 지났는데 어제 도장이면 지연");
}
expect("op-market", `${plus(marketDay, 2)}T12:00:00Z`, "늦음", 2, "이틀치 도장이 빠지면 늦음(autoBroken)");
expect("op-market", `${marketDay}T01:00:00Z`, "정상", 0, "새 날짜 도장을 이미 찍었으면 나이 0(음수가 아니다)");
console.log("collect-status stamp tests passed");
