#!/usr/bin/env node
// 홈 첫 화면 정적 선렌더 — 2026-10-08. 라이트하우스 실사이트(모바일) 홈 70점의 원인: 시세판·딜 카드·세트 격자가
// JSON(186KB)→packs.js(45KB)→렌더 뒤에야 생겨 LCP 가 5.8초였다. 같은 packs.js 를 헤드리스 크롬에서 돌려 그 결과
// HTML 을 index.html / packs.html 의 마커 구간에 미리 박아 둔다. 방문자는 HTML 만으로 첫 화면을 보고, JS 는
// 뒤에 같은 내용을 다시 그린다(같은 코드·같은 데이터라 화면이 바뀌지 않는다). 템플릿을 두 벌 두지 않는 이유다.
//
// 절차: 저장소를 로컬 http 로 띄움 → puppeteer-core(크롬)로 /?hl=en 을 열어 렌더 완료를 기다림 → 컨테이너 innerHTML 추출 →
//       마커(<!--PRERENDER:id-->…<!--/PRERENDER:id-->) 사이를 교체.
// 못 그리면(크롬·puppeteer-core 없음, 렌더 실패) 지난 선렌더의 금액을 지운다(clearMoney) — 남기면 새 데이터와 다른 금액이
//       정적 HTML 에 남는다. 시세판·딜은 통째로, 세트 격자는 추세 칸(가격·등락)만 비운다(세트 이름은 남긴다 — 가드 R1 의
//       JS 없는 본문 분량). 빈 곳은 JS 가 채운다(첫 화면이 늦어질 뿐 금액은 안 틀린다). 2026-12-14:
//       매일 워크플로는 `npm ci --omit=dev` 라 puppeteer-core(당시 devDependency)가 없어 늘 건너뛰었고, 12/11 가드 DL1(딜 금액 = 사실)이
//       생기자 옛 딜 금액이 걸려 12/11~12/13 매일 수집이 커밋되지 못했다. puppeteer-core 를 dependencies 로 옮겨 워크플로에서도 그린다.
// 규칙: head·canonical·hreflang 은 건드리지 않는다. 외부 요청은 막는다(이미지 핫링크 X, 중계기 X). 첫 2장 딜 사진은 eager.
// Run: node tools/prerender-home.js [--check]
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");
const ROOT = path.join(__dirname, "..");
const PAGES = ["index.html", "packs.html"];
const IDS = ["quickSet", "marketStatus", "tickerBoard", "todayDeals", "packList"];
// 금액이 든 구간과 못 그렸을 때 남길 내용. 격자의 추세 칸은 packs.js 가 처음 그리는 빈 꼴(<span class="packTrend" data-code>)로 되돌린다.
const MONEY = { tickerBoard: () => "", todayDeals: () => "", packList: stripTrends };
function stripTrends(inner) {
  let out = "", i = 0;
  for (;;) {
    const a = inner.indexOf('<span class="packTrend"', i);
    if (a < 0) return out + inner.slice(i);
    const code = (inner.slice(a, inner.indexOf(">", a)).match(/data-code="([^"]*)"/) || [])[1] || "";
    const re = /<span\b|<\/span>/g; re.lastIndex = a;
    let depth = 0, end = -1, m;
    while ((m = re.exec(inner))) { depth += m[0] === "</span>" ? -1 : 1; if (depth === 0) { end = re.lastIndex; break; } }
    if (end < 0) return "";              // 닫는 태그를 못 찾으면 격자를 통째로 비운다 — 옛 금액을 남기지 않는 쪽
    out += inner.slice(i, a) + `<span class="packTrend" data-code="${code}"></span>`;
    i = end;
  }
}
function between(html, id) {
  const [a, b] = marker(id);
  const i = html.indexOf(a), j = html.indexOf(b);
  return i < 0 || j < 0 || j < i ? null : html.slice(i + a.length, j);
}
const checkOnly = process.argv.includes("--check");

function chromePath() {
  const cands = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium-browser", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  return cands.find((p) => p && fs.existsSync(p)) || null;
}
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain" };
function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = decodeURIComponent(req.url.split("?")[0]);
      let p = path.join(ROOT, u.endsWith("/") ? u + "index.html" : u);
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
      fs.createReadStream(p).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}` }));
  });
}
const marker = (id) => [`<!--PRERENDER:${id}-->`, `<!--/PRERENDER:${id}-->`];
function replaceBetween(html, id, inner) {
  const [a, b] = marker(id);
  const i = html.indexOf(a), j = html.indexOf(b);
  if (i < 0 || j < 0 || j < i) return null;
  return html.slice(0, i + a.length) + inner + html.slice(j);
}
function clearMoney() {
  const pages = {};
  for (const f of PAGES) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) continue;
    let html = fs.readFileSync(p, "utf8");
    const done = [];
    for (const [id, keep] of Object.entries(MONEY)) {
      const cur = between(html, id);
      if (cur == null) continue;            // 이 페이지엔 그 구간이 없다
      const next = replaceBetween(html, id, keep(cur));
      if (next !== html) { html = next; done.push(id); }
    }
    if (done.length && !checkOnly) fs.writeFileSync(p, html, "utf8");
    pages[f] = { cleared: done };
  }
  return pages;
}

(async () => {
  const exe = chromePath();
  let puppeteer = null;
  try { puppeteer = require("puppeteer-core"); } catch {}
  if (!exe || !puppeteer) { console.log(JSON.stringify({ status: "skip", why: (!exe ? "크롬 없음" : "puppeteer-core 없음") + " — 지난 선렌더의 금액을 지움", pages: clearMoney() })); return; }
  const { srv, base } = await serve();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "opbox-prerender-"));
  const out = { status: "ok", pages: {} };
  let browser = null;
  try {
    // 띄우기도 try 안 — 크롬이 안 뜨면 아래 finally 가 서버를 닫아야 프로세스가 끝난다(밖에 두면 서버가 남아 빌드가 멈춘다).
    browser = await puppeteer.launch({ executablePath: exe, headless: true, userDataDir, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--window-size=1366,900"] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 900 });
    await page.setRequestInterception(true);
    page.on("request", (r) => (r.url().startsWith(base) || r.url().startsWith("data:") ? r.continue() : r.abort()));
    await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch {} });
    await page.goto(`${base}/?hl=en`, { waitUntil: "networkidle0", timeout: 60000 });
    // 렌더 완료 신호 = packs.js renderQuickSet 이 #quickSet 의 aria-busy 를 뗀 것(시세판·딜을 그린 같은 동기 패스에서 격자까지 그린다).
    // 예전 조건(#todayDeals .dealCard)은 지난 선렌더가 이미 채우고 있어 신호가 아니었고, 딜이 0건인 날엔 30초 뒤 실패했다.
    await page.waitForFunction(() => !document.querySelector("#quickSet[aria-busy]") && document.querySelector("#packList .packChip") && !document.querySelector("#packList .loadError"), { timeout: 30000 });
    const parts = await page.evaluate((ids) => Object.fromEntries(ids.map((id) => { const el = document.getElementById(id); return [id, el ? el.innerHTML : null]; })), IDS);
    for (const id of IDS) if (parts[id] == null) throw new Error(`${id} 를 못 찾음`);
    // 딜 사진은 eBay CDN(외부 핫링크 — 가드 I1 금지, 헤드리스에선 차단돼 hidden 으로 남는다). 정적 화면엔 우리 박스 사진
    // (card-img/box/hero/<코드>.webp, 9KB)을 넣는다 — JS 가 뜨면 같은 자리에 실제 매물 사진을 다시 그린다(크기 같아 밀림 없음).
    // 앞 2장은 즉시·우선, 나머지는 지연 — packs.js 와 같은 규칙.
    let dealIdx = 0;
    parts.todayDeals = parts.todayDeals.replace(/<span class="dealPhoto"><img\b([^>]*)>(<span class="dealLbl">([A-Z]+-\d{2})[^<]*<\/span>)/g, (m, attrs, lbl, code) => {
      const local = `card-img/box/hero/${code}.webp`;
      if (!fs.existsSync(path.join(ROOT, local))) return m;
      const i = dealIdx++;
      const a = attrs.replace(/\s(src|loading|fetchpriority|hidden|onerror)(="[^"]*")?/g, "");
      return `<span class="dealPhoto"><img${a} src="${local}" ${i < 2 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'}>${lbl}`;
    });
    const leftover = (parts.todayDeals.match(/<img[^>]*src="https?:/g) || []).length;
    if (leftover) throw new Error(`todayDeals 에 외부 이미지 ${leftover}개가 남았다 — 가드 I1`);
    // 정적 추세선은 완성된 상태로 둔다(data-static — CSS 가 그리기 애니메이션을 끈다). 느린 폰에서 첫 그리기 전 17개 선이
    // 매 프레임 다시 칠해지는 것을 막는다. JS 가 다시 그리면 그때 한 번 움직인다.
    parts.packList = parts.packList.replace(/<svg\b([^>]*class="packSpark[^"]*")/g, '<svg$1 data-static');
    for (const f of PAGES) {
      const p = path.join(ROOT, f);
      if (!fs.existsSync(p)) continue;
      let html = fs.readFileSync(p, "utf8");
      const done = [];
      for (const id of IDS) {
        const next = replaceBetween(html, id, parts[id]);
        if (next == null) continue;         // 이 페이지엔 그 구간이 없다
        if (next !== html) { html = next; done.push(id); }
      }
      if (done.length && !checkOnly) fs.writeFileSync(p, html, "utf8");
      out.pages[f] = { updated: done, bytes: html.length };
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    srv.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
  console.log(JSON.stringify(out));
})().catch((e) => {
  const why = String(e.message || e);
  console.error(JSON.stringify({ status: "failed", why, pages: clearMoney() }));
  // 워크플로에서는 그날 수집을 버리지 않는다 — 옛 금액을 지웠으니 틀린 금액은 안 나간다. 이 PC 에서는 멈춰서 고친다.
  if (process.env.GITHUB_ACTIONS) { console.log(`::warning::prerender-home 실패 — 지난 선렌더의 금액을 지우고 계속한다: ${why}`); return; }
  process.exit(1);
});
