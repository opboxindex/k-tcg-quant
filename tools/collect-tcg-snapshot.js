#!/usr/bin/env node
// TCG별 경매 시장 스냅샷 — 2026-08-07 신설.
//
// 원피스 하나만 깊게 파던 걸, 다른 TCG 는 **넓고 얕게** 같이 본다.
// 목적은 "지금 어느 게임이 잘 팔리나"를 같은 잣대로 비교하는 것이다.
//
// 왜 오늘 시작하나: 시계열은 소급 수집이 안 된다. 오늘 안 쌓으면 오늘 데이터는 영원히 없다.
// 그래서 완성형을 기다리지 않고, 지금 확실히 얻을 수 있는 것부터 append-only 로 적는다.
//
// ⚠️ 이 파일이 **아닌** 것
//  - 낙찰가가 아니다. currentBid 는 "지금 붙어 있는 값"이고 경매는 마지막 20분에 뒤집힌다
//    (실측: 종료 21분 전 $107 → 최종 $135). 그래서 필드명을 bid 로만 쓰고 sold/price 라 부르지 않는다.
//  - 거래액이 아니다. 진행 중 입찰 합계는 GMV 의 **하한**일 뿐이다. 진짜 거래액은
//    종료 후 재조회(정산)로만 나온다 — 원피스가 그렇게 하고 있고, 다른 TCG 도 다음 단계에서 붙인다.
//  - 시장 규모가 아니다. eBay 경매는 TCG 거래의 일부다(즉시구매·TCGplayer·카드마켓 제외).
//    게임끼리의 **비교**는 같은 잣대라 유효하지만, 절대 규모로 인용하면 틀린다.
//
// 비용: 게임당 (전체건수 1회 + 표본 1페이지) = 2회. 8개 게임이면 하루 16회. 무시할 수준이다.
// Run: node tools/collect-tcg-snapshot.js
const fs = require("node:fs");
const path = require("node:path");
const { TCGS, TCG_WATCH_PER_GAME, TCG_WATCH_PER_GAME_MIN, TCG_SNAPSHOT_PAGES, TCG_SNAPSHOT_CALLS, TCG_SNAPSHOT_RESERVE, TCG_GIVE_UP_HOURS } = require("./tcg-config");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "data", "tcg-snapshot.json");
const WATCH = path.join(ROOT, "data", "tcg-watch.json");
// 게임당 표본(종료 임박 순). 2026-08-19: 200 → 1000.
// 왜 늘리나: 200 건이면 입찰률 오차가 ±3%p 라 게임 간 차이를 말하기엔 거칠었다. 1000 이면 ±1.4%p.
// 전 게임을 같은 크기로 본다 — 게임마다 표본이 다르면 비교표에서 숫자의 무게가 달라져 읽는 쪽이 오해한다.
// ⚠️ eBay Browse API 는 한 호출에 limit 200 이 상한이라 5장을 이어 받는다(PAGE_SIZE × PAGES).
//    offset 은 9,999 까지라 이 방식으로도 한 검색당 최대 1만 건이다. 전수 조사는 불가능하다.
const PAGE_SIZE = 200;
const PAGES = TCG_SNAPSHOT_PAGES;   // 5 — 호출 수 계산(TCG_SNAPSHOT_CALLS)과 같은 값을 tcg-config 한 곳에서
const SAMPLE = PAGE_SIZE * PAGES;
const KEEP_DAYS = 730;
// 정산(낙찰 여부·낙찰가)까지 볼 표본. 게임당 이만큼만 감시 목록에 넣는다.
// 게임당 하루 감시(=종료 후 낙찰을 확인할) 건수. 2026-08-20: 100 → 200.
//
// 왜 늘리나: 100 이면 큰 게임이 전부 정확히 100 으로 잘려 나온다(8/19: 포켓몬·매직·유희왕 모두 100).
// 화면에 "종료 100건"으로 뜨면 그게 그 게임의 하루 규모처럼 읽힌다.
//
// 왜 무작정 늘리지 않나: **정산 처리량과 eBay 쿼터가 상한이다.** 감시 유입이 처리량을 넘으면
// 종료 후 30시간을 넘겨 조회가 막힌다 — 영원한 빈칸이 된다. 현재는 13게임 × 250 = 3,250건을
// 하루 8회로 나눠 정산하고, 실제 잔여 쿼터와 backlog/urgent 감시로 과적재를 막는다.
//
// ⚠️ 전수는 아니다. 포켓몬만 하루 4만 건이 끝난다 — 250도 1% 미만이다.
//    화면은 "우리가 종료 후 읽은 수"라고 적어야 하고, 이 값을 시장 규모로 부르면 안 된다.
// 200 → 250 (2026-09-03). 소유자 지시 "표본을 더 늘려" — 게임 4종을 빼서 생긴 몫을 남은 게임에 준다.
// 계산: 빠진 4종이 쓰던 감시 ≈ 하루 250건 + 큰 게임 8종 × +50 = +400 ≈ 서로 상쇄.
// 8회 정산과 실제 잔여 쿼터 안에서 소화한다. 밀리면 backlog·urgent·빈칸 감시가 잡는다.
// 감시 표본 상한(게임당). 실제 크기는 창 시작 시 "이번 창에서 TCG 가 읽을 수 있는 콜 수"로 정한다 — 2026-09-07.
// 250 × 13 = 3,250 을 매일 넣었지만 원피스 정산·검색·안전 몫을 뺀 TCG 몫은 보통 1,200~2,400 콜이라
// 절반 가까이 30시간 시한을 넘겨 버려졌고, 얇은 날이 만성이었다(9/6: 로카나 6·바이스 9). 유입은 처리량 안이어야 한다.
// 하한 125 = 연속성 점검(collection-continuity)의 보수적 최소. 잔여를 못 읽으면 하한을 쓴다.
const WATCH_PER_GAME_MAX = TCG_WATCH_PER_GAME;
const WATCH_PER_GAME_MIN = TCG_WATCH_PER_GAME_MIN;   // 하한은 tcg-config 한 곳에서 관리(연속성 점검과 공유)
const SNAPSHOT_CALLS = TCG_SNAPSHOT_CALLS;   // 게임당: 총계 1 + 24시간 1 + 즉시구매 1 + 표본 PAGES
function watchPerGameFor(usableCalls) {
  if (!Number.isFinite(usableCalls)) return WATCH_PER_GAME_MIN;
  const forSettle = Math.max(0, usableCalls - SNAPSHOT_CALLS) * 0.9;   // 10% 는 사라진 매물·재시도 여유
  return Math.max(WATCH_PER_GAME_MIN, Math.min(WATCH_PER_GAME_MAX, Math.floor(forSettle / TCGS.length)));
}

// 검색어는 "그 게임을 가장 넓게 잡는 것" 하나로 고정한다. 게임마다 검색어 수가 다르면 비교가 깨진다.
// (원피스 실측: 'One Piece TCG' 14,544 vs 'One Piece Card Game' 6,770 — 검색어 하나로 2배가 갈린다.)
//
// 목록 기준: 2026-08-07 실측으로 **진행 중 경매 250건 이상**인 게임만 넣는다.
// 그 아래(배틀스피리츠 24, 그랜드아카이브 19, 아코라 7)는 하루 표본이 한 자리라 비율이 의미를 잃고,
// 호출만 축낸다. 볼륨이 올라오면 그때 넣는다.
//
// ⚠️ 순서가 규칙이다. 검색어가 겹치면(일본판 포켓몬은 'Pokemon TCG' 에도 잡힌다) **먼저 나온 게임이 가져간다**.
//    그래서 좁은 검색어를 위에 둔다. 2026-08-07 실측으로 같은 매물이 pokemon·pokemonjp 양쪽에
//    기록되는 걸 가드가 잡았다 — 그대로 뒀으면 일본판이 두 번 세어져 게임 간 비교가 통째로 틀어졌다.
// 수집 제외 — 2026-09-03 소유자 지시("저 리스트는 수집하지 말고 제외시켜, 다른 걸 더 수집해").
// swu · vanguard · metazoo · fab 네 게임을 뺐다. 거래가 얇아 표본 몫만 차지했다
// (하루 종료: SWU 56 · 뱅가드 50 · 메타주·FaB 그 이하 — 포켓몬은 37,980).
// 그 몫으로 남은 게임의 감시 상한을 200→250 으로 올린다(아래 WATCH_PER_GAME).
// 이미 쌓인 원장(tcg-archive)은 append-only 그대로 둔다 — 화면에서만 빠진다. 되돌리려면
// 여기 목록에 다시 넣으면 된다(키가 같으므로 과거 데이터와 그대로 이어진다).

function loadEnv(p) {
  if (!fs.existsSync(p)) return {};
  return fs.readFileSync(p, "utf8").split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .reduce((v, l) => { const i = l.indexOf("="); if (i > -1) v[l.slice(0, i).trim()] = l.slice(i + 1).trim().replace(/^['"]|['"]$/g, ""); return v; }, {});
}
const env = { ...loadEnv(path.join(ROOT, ".env")), ...process.env };
const marketplaceId = env.EBAY_MARKETPLACE_ID || "EBAY_US";

async function token() {
  const auth = Buffer.from(`${env.EBAY_CLIENT_ID}:${env.EBAY_CLIENT_SECRET}`).toString("base64");
  const r = await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=client_credentials&scope=${encodeURIComponent("https://api.ebay.com/oauth/api_scope")}`,
  });
  if (!r.ok) throw new Error(`token ${r.status}`);
  const j = await r.json();
  if (!j.access_token) throw new Error("no access_token");
  return j.access_token;
}

async function search(tok, q, limit, sort, buying = "AUCTION", offset = 0, extraFilter = "") {
  const u = new URL("https://api.ebay.com/buy/browse/v1/item_summary/search");
  u.searchParams.set("q", q);
  u.searchParams.set("filter", `buyingOptions:{${buying}}` + (extraFilter ? `,${extraFilter}` : ""));
  u.searchParams.set("limit", String(limit));
  if (offset) u.searchParams.set("offset", String(offset));
  if (sort) u.searchParams.set("sort", sort);
  const r = await fetch(u, { headers: { Authorization: `Bearer ${tok}`, "X-EBAY-C-MARKETPLACE-ID": marketplaceId } });
  if (!r.ok) throw new Error(`search ${r.status} ${q}`);
  const j = await r.json();
  return { total: j.total ?? null, items: j.itemSummaries || [] };
}

const median = (a) => {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  return Math.round(s[Math.floor(s.length / 2)] * 100) / 100;
};

const { quota, nextReset, settleBudget, RESERVE_KEYS } = require("./ebay-budget");

(async () => {
  if (!env.EBAY_CLIENT_ID || !env.EBAY_CLIENT_SECRET) throw new Error("eBay 자격증명 없음");

  // 쿼터가 스냅샷 몫(실제 호출 TCG_SNAPSHOT_CALLS + 여유 20)에 못 미치면 조용히 건너뛴다(exit 0).
  // 워크플로에 quota gate 를 두지 않는 대신 여기서 판단한다 — 죽지 않고 다음 실행에 맡긴다.
  // 스냅샷은 하루 한 점이라 그날 한 번만 성공하면 되고, 실패로 죽으면 부분수집만 늘어난다.
  // 2026-10-14: 종전 기준 400(17게임 시절 값)은 실제 필요(104)의 4배라 잔여 200~400 인 날 00~07 UTC 실행이 전부
  // 건너뛰고 07:18 에 찍혔다(9/5~9/8·10/8~10/10). TCG 쪽 소비자는 이 몫을 남긴다(ebay-budget reserveFor "tcgSnapshot").
  const q = await quota();
  const left = q.remaining;
  if (left != null && left < TCG_SNAPSHOT_RESERVE) {
    const today = new Date().toISOString().slice(0, 10);
    const prevSnap = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
    // 오늘 점이 아직 없으면 건너뜀 도장을 감시 파일에 남긴다 — 2026-10-14 QA. 자가치유가 이걸 보고 쿼터 리셋 전까지는
    // 오늘 스냅샷을 이유로 다시 쏘지 않고(그 사이 잔여는 늘지 않는다 — 00:17~07:00 하트비트마다 빈 실행 ~14회),
    // 경고도 하루 한 번만 낸다(self-heal-policy). 점이 찍히면 도장은 지운다(아래 감시 파일 쓰기).
    if (!(prevSnap?.points || []).some((p) => p.d === today)) {
      const w = fs.existsSync(WATCH) ? JSON.parse(fs.readFileSync(WATCH, "utf8")) : { pending: [] };
      w.snapshotSkip = { d: today, at: new Date().toISOString(), reason: "quota", remaining: left, need: TCG_SNAPSHOT_RESERVE, reset: new Date(q.reset ?? nextReset()).toISOString() };
      fs.writeFileSync(WATCH, `${JSON.stringify(w)}\n`, "utf8");
    }
    console.log(JSON.stringify({ skipped: true, reason: "쿼터 부족", remaining: left, need: TCG_SNAPSHOT_RESERVE }));
    return;
  }

  // 이번 창의 TCG 몫(원피스 정산·검색·안전을 뺀 가용 콜) → 게임당 감시 표본 크기
  const tcgBudget = await settleBudget({ reserveFor: RESERVE_KEYS.TCG_SNAPSHOT_SIZE, share: 1, min: 0, max: 1e9 });
  const WATCH_PER_GAME = watchPerGameFor(tcgBudget.left == null ? null : tcgBudget.n);
  console.log(JSON.stringify({ watchPerGame: WATCH_PER_GAME, tcgUsable: tcgBudget.left == null ? null : tcgBudget.n, note: tcgBudget.note }));

  const day = new Date().toISOString().slice(0, 10);

  // 오늘 점이 이미 있으면 아무것도 하지 않는다 — 2026-08-31 신설.
  // 이건 하루 한 점을 찍는 수집이라 두 번 돌 이유가 없는데, workflow_dispatch 로 재실행하면
  // 조건 없이 다시 긁었다. 그날 실제로 eBay 가 429(호출 한도)를 돌려줘 워크플로가 죽었다.
  // 재수집이 더 나은 데이터를 주지도 않는다(같은 날 같은 시장) — 한도만 태운다.
  // 다시 찍고 싶으면 --force 를 준다.
  if (!process.argv.includes("--force")) {
    const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
    if ((prev?.points || []).some((p) => p.d === day)) {
      console.log(JSON.stringify({ status: "skip", reason: day + " 점이 이미 있다(--force 로 덮어쓰기)" }));
      return;
    }
  }

  const tok = await token();
  const games = [];
  const watchAdd = [];
  const claimed = new Set();   // 검색어가 겹칠 때 한 매물이 두 게임에 들어가는 걸 막는다

  for (const g of TCGS) {
    // 1) 전체 진행 중 건수 — limit=1 로 total 만 받는다
    const head = await search(tok, g.q, 1);
    // 즉시구매도 같이 센다. 경매는 TCG 거래의 작은 쪽이다(실측: 디지몬 경매 1,935 vs 즉구 188,221).
    // 경매만 보고 "시장"이라 하면 100배를 빠뜨린 얘기가 된다. 다만 즉구는 팔릴 때까지 몇 달도 걸려
    // "지금 걸린 개수"일 뿐이고, 낙찰률 같은 걸 낼 수는 없다 — 그래서 건수만 적는다.
    const fixed = await search(tok, g.q, 1, null, "FIXED_PRICE");
    // 24시간 안에 끝나는 경매가 몇 개인가 — eBay 가 직접 알려주는 **실제 수**다(표본이 아니다).
    // 2026-08-20 실측: 포켓몬 37,988건. 우리가 종료 후 실제로 읽는 건 현재 최대 250건이라,
    // 화면에 표본만 내보내면 그게 하루 규모처럼 읽힌다. 둘을 나란히 둔다.
    //   endingToday = 그날 실제로 끝나는 수 · ended/sold = 우리가 확인한 수
    // ⚠️ 종료일 필터는 itemEndDate:[..날짜] 형식이어야 먹는다. [시작..끝] 로 주면 조용히 무시된다
    //    (실측: 필터 없음 292,720 vs 잘못된 범위 293,469 — 오히려 늘었다).
    const endAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const ending = await search(tok, g.q, 1, null, "AUCTION", 0, `itemEndDate:[..${endAt}]`);
    // 2) 종료 임박 순 표본 — 입찰이 붙은 비율과 현재가 분포를 본다
    const items = [];
    for (let pg = 0; pg < PAGES; pg++) {
      const r = await search(tok, g.q, PAGE_SIZE, "endingSoonest", "AUCTION", pg * PAGE_SIZE);
      if (!r.items.length) break;              // 매물이 표본보다 적은 게임(디지몬 등)은 일찍 끝난다
      items.push(...r.items);
      if (r.items.length < PAGE_SIZE) break;
    }
    let withBids = 0;
    const bids = [];
    let bidSum = 0;
    for (const it of items) {
      const n = Number.isFinite(it.bidCount) ? it.bidCount : 0;
      const v = Number(it.currentBidPrice?.value);
      const cur = it.currentBidPrice?.currency;
      if (n > 0) withBids += 1;
      if (n > 0 && cur === "USD" && v > 0) { bids.push(v); bidSum += v; }
    }
    // 낙찰률·거래액은 끝난 뒤에야 알 수 있다. 표본 앞쪽(가장 먼저 끝나는 것들)을 감시 목록에 넣어
    // settle-tcg.js 가 종료 후 다시 읽게 한다. 표본을 "종료 임박 순" 앞에서 자르는 이유는,
    // 다음 실행 전에 끝나야 놓치지 않기 때문이다.
    // watchEnding = 감시에 넣은 표본 중 24시간 안에 끝나는 수(위 endAt 과 같은 시한) — 2026-12-18. 정산 연속성 점검
    // (collection-continuity settlementShortfall)의 기준이다. 이베이 total(endingToday)은 검색이 실제로 돌려주는 매물보다 크다
    // (팰월드 12-16: 진행 276 중 받은 표본 58, 24시간 종료 31 인데 감시에 든 그날 종료분은 7건·전부 정산). total 만 기준으로 삼으면
    // 작은 게임은 다 읽고도 매일 "처리량 부족"이 떠서 손으로 known-gaps 에 등록해야 했다. 우리가 읽기로 한 수를 같이 남긴다.
    const dueBy = Date.parse(endAt);
    let watchEnding = 0;
    let taken = 0;
    for (const it of items) {
      if (taken >= WATCH_PER_GAME) break;
      if (!it.itemId || !it.itemEndDate) continue;
      // 한 매물은 한 게임에만 속한다. 앞선(더 좁은) 검색어가 이미 가져갔으면 건너뛴다.
      if (claimed.has(it.itemId)) continue;
      claimed.add(it.itemId);
      watchAdd.push({ g: g.k, id: it.itemId, end: it.itemEndDate, seen: day });
      taken += 1;
      if (Date.parse(it.itemEndDate) <= dueBy) watchEnding += 1;
    }
    games.push({
      k: g.k,
      live: head.total,                                   // eBay 가 알려준 진행 중 경매 수(재고)
      endingToday: ending.total ?? null,                  // 24시간 안에 끝나는 실제 수 — 표본이 아니다
      watchEnding,                                        // 감시에 넣은 표본 중 24시간 안에 끝나는 수(위 주석)
      liveFixed: fixed.total,                             // 진행 중 즉시구매 수 (건수만 — 낙찰 개념이 없다)
      sampled: items.length,
      withBids,                                           // 표본 중 입찰이 하나라도 붙은 건수
      bidRate: items.length ? Math.round(withBids / items.length * 1000) / 10 : null,
      medBid: median(bids),                               // 진행 중 현재가 중앙값(낙찰가 아님)
      bidSum: Math.round(bidSum),                         // 표본의 현재 입찰 합계 — GMV 하한
      bidN: bids.length,
    });
  }

  // 아무것도 못 받았는데 "성공"으로 끝나면, 그날 한 줄이 0 으로 박히고 아무도 모른다.
  // eBay 응답 형태가 바뀌거나 자격증명이 만료되면 정확히 이렇게 된다 — 여기서 터뜨린다.
  const alive = games.filter((g) => g.live > 0).length;
  if (alive < Math.ceil(TCGS.length / 2)) {
    throw new Error(`물량이 잡힌 게임이 ${alive}/${TCGS.length} 뿐이다 — 응답 형식이나 자격증명을 의심할 것`);
  }
  if (!watchAdd.length) throw new Error("감시 목록에 넣을 매물을 하나도 못 받았다");

  // 감시 목록 — 이미 들어 있는 id 는 새로 넣지 않는다(중복 정산 방지).
  const prevWatch = fs.existsSync(WATCH) ? JSON.parse(fs.readFileSync(WATCH, "utf8")) : { pending: [] };
  const byId = new Map(prevWatch.pending.map((p) => [p.id, p]));
  const fresh = watchAdd.filter((p) => !byId.has(p.id));
  // 표본 승격 — 2026-10-14 QA. 표본에 든 매물이 이미 여유분(extra)으로 감시 중이면 그 항목을 오늘 표본으로 바꾼다(extra 를 빼고
  // seen = 오늘, 게임 = 표본을 고른 게임). 종전엔 여유분으로 남아 표본의 가장 먼저 끝나는 앞부분이 표본 낙찰률·tcg-series·ai-data
  // 에서 빠졌다(10/12 unionarena 표본 126건 중 79건, digimon 58건). 바꾸는 것은 감시 파일이고 원장은 그대로다 — 정산이 이 항목을
  // 읽을 때 표본 행으로 적힌다. 전날 표본(extra 아님)은 그날 표본으로 남긴다. 그 전 날은 data/tcg-archive-seen.json promoted.
  const promoted = [];
  for (const p of watchAdd) {
    const had = byId.get(p.id);
    if (!had || !had.extra) continue;
    delete had.extra;
    had.seen = p.seen;
    had.g = p.g;
    promoted.push(p);
  }
  // watched = 그날 표본으로 감시에 넣은 수(게임별, 새로 넣은 것 + 여유분에서 승격한 것) — 2026-10-14. "그날 표본 중 몇 건을
  // 종료 후 읽었나"(표본일 기준 회수율, audit-series-gaps)의 분모다. 이미 감시 중이던 전날 표본은 그날 표본으로 남으므로 세지 않는다.
  // 그 전 날의 분모는 git 감시 이력에서 복원했다(data/tcg-archive-seen.json sampled, tools/build-tcg-archive-seen.js).
  const watchedBy = {};
  for (const p of fresh.concat(promoted)) watchedBy[p.g] = (watchedBy[p.g] || 0) + 1;
  for (const g of games) g.watched = watchedBy[g.k] || 0;

  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : { points: [] };
  // 하루 한 줄. 같은 날 다시 돌면 덮어쓴다(하루가 지나면 다시 쓰지 않는다).
  // at = 이 점을 찍은 시각(UTC) — 2026-10-13 추가. 감시 표본이 "이 시각 직후 끝나는 경매"라 낙찰률이 시각을 탄다
  // (tcg-config TCG_SNAPSHOT_STD_HOURS). 그 전 점의 at 은 git 이력의 updated 로 채웠다. 가드 A5 가 10/14 이후 필수로 본다.
  const points = prev.points.filter((p) => p.d !== day).concat([{ d: day, at: new Date().toISOString(), games }]);
  points.sort((a, b) => a.d.localeCompare(b.d));
  const cut = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString().slice(0, 10);

  fs.writeFileSync(OUT, `${JSON.stringify({
    basis: "Live eBay auction listings by trading card game, sampled once a day",
    note: "live is how many auction listings, and liveFixed how many fixed-price listings, eBay reports for that game's search term right now -- a snapshot, not a period total. The rest comes from a sample of up to 1,000 listings ending soonest (every game is sampled the same way): withBids counts how many already have a bid, medBid is the median current bid, and bidSum adds those bids up. Current bids are not winning bids -- auctions move in their final minutes -- so bidSum is a floor for turnover, never the turnover itself. Search terms can overlap -- a Japanese Pokemon card matches both Pokemon queries -- so each listing is claimed by the first game in order and never counted twice in the settled sample. The live and liveFixed counts come straight from eBay and cannot be split that way, so Pokemon (Japanese) is contained inside Pokemon there: never add those two together. at is when that day's point was taken (UTC); the settled sample is the auctions ending soonest at that moment, so it depends on the hour. watched is how many of that sample went on the settlement watch list as that day's sample -- newly added, plus listings already being read as leftover-quota extras, which are switched to the sample (listings already in an earlier day's sample stay with that day). watchEnding (points from 2026-12-19) is how many of the listings put on the watch at that moment end within 24 hours; eBay's totals can exceed what its search actually returns (Palworld: about 270 reported live, about 60 returned), so for a small game watchEnding is the count that can actually be read. Games are comparable to each other because every game is measured the same way, but none of these numbers is the size of that game's market: eBay auctions are only one channel, and fixed-price sales are excluded. Terms of use: https://opboxindex.com/free-data.html#terms",
    marketplace: marketplaceId,
    sampleSize: SAMPLE,
    terms: Object.fromEntries(TCGS.map((g, i) => [g.k, { name: g.nm, query: g.q, order: i }])),
    updated: new Date().toISOString(),
    points: points.filter((p) => p.d >= cut),
  })}\n`, "utf8");

  // 종료 후 시한(tcg-config TCG_GIVE_UP_HOURS)이 지나도 못 읽은 건 버린다 — 추측값을 채우느니 비워 둔다.
  const cutoff = Date.now() - TCG_GIVE_UP_HOURS * 3600 * 1000;
  const pending = prevWatch.pending
    .filter((p) => Date.parse(p.end) > cutoff)
    .concat(fresh);
  // checkedAt(정산이 돈 시각) 같은 다른 키는 보존한다 — 자가치유가 "이번 창에 정산이 있었나"를 이걸로 본다.
  // 2026-09-04: 날짜가 바뀐 첫 스냅샷이 파일을 통째로 다시 써서 도장을 지웠고, 자가치유가 헛경고를 냈다.
  // 쿼터 부족 건너뜀 도장(snapshotSkip)만은 지운다 — 점이 찍혔으니 끝난 일이다.
  const { snapshotSkip: _done, ...keepWatch } = prevWatch;
  fs.writeFileSync(WATCH, `${JSON.stringify({
    ...keepWatch,
    note: "Auctions we are waiting to settle, one row per listing. settle-tcg.js re-reads each after it ends and writes the outcome to data/tcg-archive. Entries older than 30 hours past their end time are dropped rather than guessed at.",
    updated: new Date().toISOString(),
    pending,
  })}\n`, "utf8");

  console.log(JSON.stringify({
    status: "ok", day, games: games.length,
    watchAdded: fresh.length, watchPromoted: promoted.length, watchPending: pending.length, watchPerGame: WATCH_PER_GAME,
    rows: games.map((g) => `${g.k} auc=${g.live} fix=${g.liveFixed} bid=${g.bidRate}% med=${g.medBid}`),
  }, null, 1));
})().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
