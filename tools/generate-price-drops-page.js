#!/usr/bin/env node
"use strict";
// 박스 하락 표 — price-drops.html 한 장(제자리 갱신). 2026-12-28 신설.
//
// 왜: 12-28 원장에서 영문판 24세트 중 21세트, 일본판 11세트 중 9세트가 4주 전보다 내렸는데 그걸 한눈에 보는 화면이 없었다(홈 4주 등락 띠는
//     일본판만, 오른 세트부터). 검색 자동완성에도 "one piece tcg price drop"·"prices dropping" 이 있는데 받을 페이지가 없었다.
// 규칙
//  · 숫자는 전부 사실 파일 boxTrend(tools/build-site-facts.js)·sets[code].ask — 여기서는 그리기만 한다. 가드 DR1 이 다시 대조한다.
//  · 표·라벨만(데이터 페이지 규칙). 값이 없으면 "—". 왜 내렸는지·더 내릴지는 쓰지 않는다.
//  · eBay 링크는 고지(affTop) 뒤에만(가드 E1).
// Run: node tools/generate-price-drops-page.js
const fs = require("node:fs");
const path = require("node:path");
const { navHtml } = require("./site-nav");
const { kfTableAny, KF_CSS_ANY, AFF_TOP, buyLink, esc, usd } = require("./set-page-shared");

const ROOT = path.join(__dirname, "..");
const SITE = "https://opboxindex.com";
const FILE = "price-drops.html";
const CACHE = (fs.readFileSync(path.join(ROOT, "packs.js"), "utf8").match(/DATA_VERSION = "([^"]+)"/) || [])[1] || "dev";
const F = require("./build-site-facts").load();
const T = F.boxTrend;
if (!T.rows.length) throw new Error("boxTrend 행이 없다 — box-sold-series 를 먼저 만들어야 한다");

const ED = { jp: ["JP", "Japanese", "일본판"], en: ["EN", "English", "영문판"] };
const time = (iso) => `<time datetime="${esc(iso)}">${esc(iso)}</time>`;
const href = (r) => `sets/${r.code.toLowerCase()}${r.ed === "en" ? "-english" : ""}.html`;
const pctText = (p) => `${p > 0 ? "+" : ""}${p.toFixed(1)}%`;
const cls = (p) => (p > 0 ? "up" : p < 0 ? "down" : "flat");
const chg = (c) => (c ? `<td class="num ${cls(c.pct)}" title="vs ${esc(c.basis)}">${pctText(c.pct)}</td>` : `<td class="num">—</td>`);

// 최근 13주 선 — 주간 점 사이가 8일 넘게 벌어지면 잇지 않는다(홈 격자 packs.js 와 같은 규칙).
function spark(r) {
  if (r.pts.length < 3) return "";
  const W = 84, H = 20, P = 2, t = r.pts.map((p) => Date.parse(p.d)), v = r.pts.map((p) => p.usd);
  const lo = Math.min(...v), hi = Math.max(...v), mid = (lo + hi) / 2, span = Math.max(hi - lo, mid * 0.08) || 1, ts = t[t.length - 1] - t[0] || 1;
  const xy = v.map((x, i) => [P + ((t[i] - t[0]) / ts) * (W - 2 * P), P + (1 - (x - (mid - span / 2)) / span) * (H - 2 * P)]);
  const d = xy.map(([x, y], i) => `${i && t[i] - t[i - 1] <= 8 * 864e5 ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  const [x, y] = xy[xy.length - 1];
  return `<svg class="pdSpark ${r.w4 ? cls(r.w4.pct) : "flat"}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2" fill="currentColor"/></svg>`;
}
const row = (r) => {
  const s = F.sets[r.code], ask = s.ask[r.ed];
  const buy = ask ? buyLink({ url: ask.url, price: ask.total, spot: `drops-${r.code.toLowerCase()}-${r.ed}` }) : "";
  return `          <tr data-code="${r.code}" data-ed="${r.ed}"><th scope="row"><a href="${href(r)}">${r.code}</a> <i class="pdEd">${ED[r.ed][0]}</i><small class="pdName">${esc(s.nameFull || s.nameEn || "")}</small>${spark(r)}</th>`
    + `<td class="num"><b>${usd(r.usd)}</b><small>${r.d.slice(5)} · n=${r.n}</small>${r.reprint ? `<small data-ko="재판(화이트)">reprint (White)</small>` : ""}${r.low ? `<small class="pdLow"><span data-ko="최저 · 이후">lowest since</span> ${r.low.since.slice(5)}</small>` : ""}</td>`
    + chg(r.w4) + chg(r.w8) + chg(r.w13).replace('class="num', 'class="pd13 num') + `<td class="num">${buy || "—"}</td></tr>`;
};

const first = (ed) => T.rows.find((r) => r.ed === ed && !r.thin && r.w4 && r.w4.pct < 0) || null;
const C = T.count, fEn = first("en"), fJp = first("jp");
const fall = (r) => `<b class="down">${pctText(r.w4.pct)}</b> <a href="${href(r)}">${r.code}</a> <small>${usd(r.usd)} · ${time(r.d)}</small>`;
const kf = kfTableAny([
  ["down-en", "English boxes down, 4 weeks", "4주 전보다 내린 영문판", `<b>${C.en.down}</b> <small><span data-ko="/ ${C.en.n}세트 · 상승 ${C.en.up}">of ${C.en.n} · ${C.en.up} up</span></small>`],
  ["down-jp", "Japanese boxes down, 4 weeks", "4주 전보다 내린 일본판", `<b>${C.jp.down}</b> <small><span data-ko="/ ${C.jp.n}세트 · 상승 ${C.jp.up}">of ${C.jp.n} · ${C.jp.up} up</span></small>`],
  fEn ? ["fall-en", "Largest fall, English", "가장 많이 내린 영문판", fall(fEn)] : null,
  fJp ? ["fall-jp", "Largest fall, Japanese", "가장 많이 내린 일본판", fall(fJp)] : null,
  ["low", "At their lowest sold median", "집계 이후 최저", `<b>${C.en.low}</b> <span data-ko="영문판">English</span> · <b>${C.jp.low}</b> <span data-ko="일본판">Japanese</span>`],
], { label: "Price drops key facts", caption: `<span data-ko="원피스 부스터 박스 · 이베이 완료 거래 중앙값">One Piece booster boxes · completed eBay sale medians</span> · ${time(T.asOf)}` });

const title = "One Piece TCG Price Drops — Booster Boxes, Updated Daily";
const desc = `One Piece booster box prices against 4, 8 and 13 weeks ago, from completed eBay sales: ${C.en.down} of ${C.en.n} English and ${C.jp.down} of ${C.jp.n} Japanese boxes are down over 4 weeks. Data ${T.asOf}.`;

// 문답 — 답은 숫자만. 화면 문답 = JSON-LD(같은 배열).
const say = (r) => `${r.code} ${ED[r.ed][1]} at ${usd(r.usd)} (${pctText(r.w4.pct)}, ${r.d})`;
const R = T.range;
const faqs = [
  { q: "Are One Piece TCG booster box prices dropping?", a: `As of ${T.asOf}, ${C.en.down} of ${C.en.n} English boxes and ${C.jp.down} of ${C.jp.n} Japanese boxes with a current median sell below their median 4 weeks earlier; ${C.en.up} English and ${C.jp.up} Japanese are above it.` },
  fEn && fJp ? { q: "Which One Piece booster box dropped the most?", a: `Over 4 weeks: ${say(fEn)} and ${say(fJp)}, by median completed eBay sale.` } : null,
  R.en && R.jp ? { q: "What is the cheapest One Piece booster box right now?", a: `By median completed eBay sale, ${R.jp.min.codes.join(", ")} Japanese at ${usd(R.jp.min.usd)} and ${R.en.min.codes.join(", ")} English at ${usd(R.en.min.usd)}; data ${T.asOf}.` } : null,
].filter(Boolean);
const jsonLd = (o) => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...o })}</script>`;
const org = { "@type": "Organization", name: "OP Box Index", url: `${SITE}/` };
const firstBasis = T.rows.flatMap((r) => [r.w4, r.w8, r.w13]).filter(Boolean).map((c) => c.basis).sort()[0] || T.asOf;

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <script async src="https://www.googletagmanager.com/gtag/js?id=G-P73SE1WVD0"></script>
    <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-P73SE1WVD0');</script>
    <script defer src="/track.js"></script>
    <meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1" />
    <link rel="canonical" href="${SITE}/${FILE}" />
    <link rel="icon" href="favicon.svg" type="image/svg+xml" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(desc)}" />
    <meta property="og:site_name" content="OP Box Index" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(desc)}" />
    <meta property="og:url" content="${SITE}/${FILE}" />
    <meta property="og:image" content="${SITE}/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
    ${jsonLd({ "@type": "Dataset", name: "One Piece TCG booster box price changes over 4, 8 and 13 weeks", description: "Median completed eBay sale of sealed One Piece Card Game booster boxes, Japanese and English editions, against the same median 4, 8 and 13 weeks earlier.", url: `${SITE}/${FILE}`, dateModified: T.asOf, temporalCoverage: `${firstBasis}/${T.asOf}`, creator: org, license: "https://creativecommons.org/licenses/by/4.0/", isAccessibleForFree: true, variableMeasured: ["Median completed sale (USD)", "4-week change", "8-week change", "13-week change"] })}
    ${jsonLd({ "@type": "FAQPage", mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) })}
    ${jsonLd({ "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "OP Box Index", item: `${SITE}/` }, { "@type": "ListItem", position: 2, name: "Price drops", item: `${SITE}/${FILE}` }] })}
    <link rel="stylesheet" href="styles.css?v=${CACHE}" />
    <script defer src="lang-toggle.js?v=${CACHE}"></script>
    <meta name="theme-color" content="#201f1e" />
    <style>
${KF_CSS_ANY}
      .pdPage { max-width: 860px; margin: 0 auto; padding: 20px clamp(14px,3vw,28px) 44px; }
      .pdPage h1 { margin: 6px 0; font-size: clamp(23px,4vw,32px); line-height: 1.2; }
      .pdPage h2 { font-size: 19px; margin: 24px 0 4px; }
      .pdPage .kfTable td a { color: var(--accent); }
      .pdTable { width: 100%; border-collapse: collapse; font-size: 14px; margin: 8px 0 6px; }
      .pdTable th, .pdTable td { padding: 8px 9px; border-bottom: 1px solid var(--line); vertical-align: top; }
      .pdTable thead th { color: var(--muted); font-size: 12.5px; font-weight: 600; text-align: right; vertical-align: bottom; line-height: 1.3; }
      .pdTable thead th:first-child, .pdTable tbody th { text-align: left; }
      .pdTable tbody th a { color: var(--accent); font-weight: 700; }
      .pdTable td.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
      .pdTable small { display: block; color: var(--muted); font-size: 12px; font-weight: 500; }
      .pdTable a.rowBuy { padding: 0 0 6px; }
      .pdEd { font-style: normal; font-size: 12px; color: var(--muted); font-weight: 600; }
      .pdSpark { display: block; width: 84px; height: 20px; margin-top: 3px; }
      .pdPage .up { color: var(--green); } .pdPage .down { color: var(--red); } .pdPage .flat { color: var(--muted); }
      .pdTable small.pdLow { color: var(--red); }
      .pdNote { color: var(--muted); font-size: 12.5px; line-height: 1.6; margin: 6px 0 0; }
      @media (max-width: 640px) {
        .pdTable { font-size: 13.5px; }
        .pdTable th, .pdTable td { padding: 8px 4px; }
        .pdTable th:first-child { padding-left: 0; } .pdTable th:last-child, .pdTable td:last-child { padding-right: 0; }
        .pdTable .pd13, .pdTable small.pdName { display: none; }
        .pdSpark { width: 66px; height: 16px; }
      }
    </style>
  </head>
  <body>
    <a class="skipLink" href="#main-content">Skip to main content</a>
    <header class="topbar">
      <a class="brand" href="./"><span class="brandMark">OP</span><span><strong>OP Box Index</strong><small>Booster box research</small></span></a>
      ${navHtml("")}
    </header>
    <main id="main-content" class="pdPage">
      <p class="eyebrow" data-ko="시세 · 기준일 ${esc(T.asOf)} · 매일 갱신">Prices · data ${esc(T.asOf)} · refreshed daily</p>
      <h1 data-ko="원피스 카드 박스 하락 폭">One Piece TCG price drops — booster boxes</h1>
      ${kf}
      ${AFF_TOP}
      <h2 id="boxes" data-ko="박스별 — 많이 내린 순">By box — largest 4-week fall first</h2>
      <table class="pdTable tblFit">
        <thead><tr><th data-ko="박스">Box</th><th data-ko="판매 중앙값">Sold median</th><th data-ko="4주">4 wk</th><th data-ko="8주">8 wk</th><th class="pd13" data-ko="13주">13 wk</th><th data-ko="최저 매물">Lowest ask</th></tr></thead>
        <tbody>
${T.rows.map(row).join("\n")}
        </tbody>
      </table>
      <p class="pdNote" data-ko="판매 중앙값 = 이베이 즉시구매 완료 거래(28~56일 창) · n = 창 안 판매 건수 · 4·8·13주 = 28·56·91일 이상 앞선 마지막 중앙값 대비 · 최저 = 그 날짜부터 쌓은 주간 중앙값 중 가장 낮음 · 최저 매물 = 검증된 이베이 매물(배송비 포함) · 28일 안에 날짜가 찍힌 중앙값이 있는 박스만">Sold median = completed eBay Buy It Now sales, 28–56 day window · n = sales in the window · 4 / 8 / 13 wk = vs the last median at least 28 / 56 / 91 days earlier · lowest since = lowest weekly median since that date · Lowest ask = verified eBay listing incl. shipping · boxes with a median dated within 28 days</p>
      <h2 id="faq" data-ko="질문">Questions</h2>
      <div class="faqList">
      ${faqs.map((f) => `<details class="homeFaq"><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("\n      ")}
      </div>
      <p class="pdNote"><a href="box-prices.html" data-ko="전체 박스 시세">All box prices</a> · <a href="weekly.html" data-ko="이번 주">This week</a> · <a href="market-2026.html" data-ko="2026 월별">2026 by month</a> · <a href="compare.html" data-ko="세트 비교">Compare sets</a> · <a href="free-data.html" data-ko="무료 데이터">Free data (CSV / JSON)</a></p>
    </main>
    <footer class="footer">
      <p>OP Box Index is a data-driven research site, not investment advice.</p>
      <nav aria-label="Footer navigation"><a href="about.html">About</a><a href="methodology.html">Methodology</a><a href="free-data.html">Free data (CSV)</a><a href="privacy.html">Privacy</a><a href="disclaimer.html">Disclaimer</a></nav>
    </footer>
  </body>
</html>
`;
fs.writeFileSync(path.join(ROOT, FILE), html, "utf8");

// 사이트맵 — 없을 때만 추가(기존 항목은 건드리지 않는다). lastmod 는 sync-sitemap-lastmod 가 본문 해시로 정한다.
const smPath = path.join(ROOT, "sitemap.xml");
const sm = fs.readFileSync(smPath, "utf8"), loc = `${SITE}/${FILE}`;
const added = !sm.includes(`<loc>${loc}</loc>`);
if (added) fs.writeFileSync(smPath, sm.replace("</urlset>", `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${T.asOf}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.8</priority>\n  </url>\n</urlset>`), "utf8");
console.log(JSON.stringify({ wrote: FILE, rows: T.rows.length, asOf: T.asOf, sitemapAdded: added }));
