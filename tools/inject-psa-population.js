#!/usr/bin/env node
// articles/psa-population-and-prices.html 의 세트별 PSA 인구 표와, 그 표에서 나온 문장(범위·최대/최소·최근 세트)을 site-facts 로 다시 쓴다 — 2026-12-15.
//
// 왜: 표가 2026-07-26 값에서 멈춰 있었다(OP-16 729장 — 12월 원장은 25,655장). "매주 추적하는 숫자"라고 쓴 글이 다섯 달 전 값을 보여 줬고,
//     검색·답변 AI 가 이 글을 인용하면 낡은 값이 나간다(품질 점수판 F3·AI2).
//
// 규칙
//  · 원천은 세트 페이지와 같은 data/derived/site-facts.json 의 sets[code].grading.psa.jp(total·gems·gemRate·updated) 하나.
//  · 발매된 세트 중 총량·PSA 10 비율이 둘 다 있는 세트만 행으로. 없으면 지어내지 않고 뺀다. 정렬은 총량 큰 순.
//  · 표 날짜("as of")는 행들의 updated 중 가장 이른 날 — 누적은 늘기만 하므로 보수적인 쪽.
//  · 행이 MIN_ROWS 미만이거나 마커가 없으면 쓰지 않고 실패한다(조용히 낡는 것보다 빌드가 멈추는 게 낫다).
//  · 날짜(dateModified·바이라인)는 sync-article-dates.js 가 본문이 바뀐 날로 맞춘다 — 여기서 쓰지 않는다.
// Run: node tools/inject-psa-population.js     (가드 PAGES-VS-FACTS/PP1 이 같은 원천과 대조한다)
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const REL = "articles/psa-population-and-prices.html";
const MIN_ROWS = 5;
const int = (n) => Math.round(n).toLocaleString("en-US");
const pct = (n) => Number(n).toFixed(1) + "%";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** site-facts → 표 행·문장에 쓸 값. 순수 함수(가드·시험이 같이 쓴다). */
function model(F) {
  const rows = [];
  for (const code of F.order.all) {
    const s = F.sets[code], p = s && s.grading && s.grading.psa && s.grading.psa.jp;
    if (!s || s.unreleased || !p || !(p.total > 0) || p.gemRate == null || !/^\d{4}-\d{2}-\d{2}$/.test(p.updated || "")) continue;
    rows.push({ code, name: s.nameEn, total: p.total, gemRate: p.gemRate, updated: p.updated, release: s.release || "" });
  }
  rows.sort((a, b) => b.total - a.total || a.code.localeCompare(b.code));
  if (rows.length < MIN_ROWS) return null;
  const asOf = rows.map((r) => r.updated).sort()[0];
  const byRate = [...rows].sort((a, b) => a.gemRate - b.gemRate || a.code.localeCompare(b.code));
  const lo = byRate[0], hi = byRate[byRate.length - 1], big = rows[0], small = rows[rows.length - 1];
  const newest = rows.filter((r) => r.release).sort((a, b) => a.release.localeCompare(b.release) || a.code.localeCompare(b.code)).slice(-2).map((r) => r.code);
  return { rows, asOf, lo, hi, big, small, newest };
}

function render(m) {
  const table = `<table class="tblFit">
        <caption>PSA population and gem rate by One Piece set (Japanese, as of ${m.asOf})</caption>
        <thead><tr><th>Set</th><th>Total graded</th><th>Gem rate</th></tr></thead>
        <tbody>
${m.rows.map((r) => `          <tr><td>${r.code}${r.name ? " " + esc(r.name) : ""}</td><td>${int(r.total)}</td><td>${pct(r.gemRate)}</td></tr>`).join("\n")}
        </tbody>
      </table>`;
  const ratio = m.big.total / m.small.total;
  const times = ratio >= 2 ? `over ${Math.floor(ratio)}&times;` : `about ${ratio.toFixed(1)}&times;`;
  const spread = `<p>The gem-rate range across sets is <strong>${pct(m.lo.gemRate)} (${m.lo.code}) to ${pct(m.hi.gemRate)} (${m.hi.code})</strong>. In this submitted sample, ${pct(100 - m.lo.gemRate)} of ${m.lo.code} submissions missed PSA 10 while ${m.hi.code} recorded a PSA 10 on ${pct(m.hi.gemRate)} of submissions. The comparison does not isolate print quality because each set has a different card mix, submission strategy and sample size.</p>
      <p>Population size adds supply context. ${m.big.code} has <strong>${int(m.big.total)}</strong> recorded grades, ${times} ${m.small.code}'s ${int(m.small.total)}. A high count can reflect strong collecting demand, greater submission volume, more time in market or all three. It is not proof of how many boxes were opened, and it does not guarantee that graded copies trade frequently.</p>`;
  return { table, spread, newest: m.newest.join(", ") };
}

const BLOCKS = ["PSA-POP-TABLE", "PSA-POP-SPREAD", "PSA-POP-NEWEST"];
const blockRe = (k) => new RegExp(`(<!-- ${k}:START -->)[\\s\\S]*?(<!-- ${k}:END -->)`);

function apply(html, F) {
  const m = model(F);
  if (!m) throw new Error(`${REL}: PSA 인구 값이 있는 세트가 ${MIN_ROWS}개 미만 — 쓰지 않는다`);
  for (const k of BLOCKS) if (!blockRe(k).test(html)) throw new Error(`${REL}: 마커 ${k} 가 없다`);
  const r = render(m);
  const put = (h, k, body, pad) => h.replace(blockRe(k), (_x, a, b) => `${a}${pad}${body}${pad}${b}`);
  let out = put(html, "PSA-POP-TABLE", r.table, "\n      ");
  out = put(out, "PSA-POP-SPREAD", r.spread, "\n      ");
  out = put(out, "PSA-POP-NEWEST", r.newest, "");
  return { out, m };
}

if (require.main === module) {
  const file = path.join(ROOT, REL);
  const raw = fs.readFileSync(file, "utf8"), crlf = raw.includes("\r\n");
  const F = JSON.parse(fs.readFileSync(path.join(ROOT, "data/derived/site-facts.json"), "utf8"));
  const { out, m } = apply(raw.replace(/\r\n/g, "\n"), F);
  const next = crlf ? out.replace(/\n/g, "\r\n") : out;
  if (next !== raw) fs.writeFileSync(file, next, "utf8");
  console.log(JSON.stringify({ status: next !== raw ? "updated" : "unchanged", rows: m.rows.length, asOf: m.asOf, range: `${m.lo.code} ${m.lo.gemRate} ~ ${m.hi.code} ${m.hi.gemRate}`, largest: m.big.code, smallest: m.small.code, newest: m.newest }));
}

module.exports = { model, render, apply, REL, BLOCKS, MIN_ROWS };
