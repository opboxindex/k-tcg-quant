#!/usr/bin/env node
// TCG 경매 정산 — 2026-08-07 신설. 끝난 경매를 다시 읽어 "팔렸는지, 얼마에"를 기록한다.
//
// collect-tcg-snapshot.js 가 게임별로 감시 목록에 넣어둔 매물을, 종료된 뒤 getItem 으로 재조회한다.
// Browse API 의 getItem 은 경매가 끝난 뒤에도 응답하고 bidCount / currentBidPrice /
// estimatedSoldQuantity 를 준다 — 이게 승인 없이 실거래를 쌓을 수 있는 유일한 경로다.
//
// ⚠️ 원피스 원장(data/auction-archive)과 **절대 섞지 않는다**. 그쪽은 세트·카드번호·등급까지 분류된
//    깊은 원장이고, 이쪽은 게임 단위 얕은 원장이다. 한 파일에 담으면 원피스 통계가 오염된다.
//
// ⚠️ soldQuantity 가 0/미상이면 "팔림"으로 적지 않는다. 유찰도 데이터다(낙찰률의 분모).
// Run: node tools/settle-tcg.js
const fs = require("node:fs");
const path = require("node:path");
const { settleBudget, RESERVE_KEYS } = require("./ebay-budget");
const { TCG_GIVE_UP_HOURS } = require("./tcg-config");

const ROOT = path.join(__dirname, "..");
const WATCH = path.join(ROOT, "data", "tcg-watch.json");
const ARCHIVE = path.join(ROOT, "data", "tcg-archive");
// 하루에 감시 목록으로 들어오는 양(17게임 × 200 = 3,400)보다 처리 능력이 커야 밀리지 않는다.
// 900 × 하루 4회 = 3,600 — 여유 6%. 이보다 낮추면 못 읽은 채 30시간이 지나 영영 빈칸이 되는 건이 생긴다.
// 한 번에 정산할 건수. 2026-08-20: 600 → 900.
// 감시 유입이 게임당 500(17게임 = 하루 약 8,900건)으로 늘었는데 600 × 12회 = 7,200 이라
// 하루 1,700건씩 밀렸다. 밀린 건은 종료 후 30시간이 지나면 eBay 가 조회를 막아 영원한 빈칸이 된다.
// 실측: 622건 처리에 5분 38초(건당 0.54초) — 900건이면 약 8분, 워크플로 타임아웃 20분 안에 든다.
// 2026-09-02: 고정값 → 잔여 쿼터에서 계산. 원피스와 반대로 TCG 는 감시 유입이 정산 능력을
// 넘어서는 쪽이라(게임당 200건 × 17게임 × 4회), 쿼터가 남으면 더 처리하고 없으면 줄여야 한다.
// 배분 규칙은 tools/ebay-budget.js 한 곳에 있다.
const MIN_PER_RUN = 60;
const MAX_PER_RUN_CAP = 1500;     // 워크플로 타임아웃(30분) 안에 드는 상한 — 건당 0.54초 ≈ 13.5분. 창 마감 드레인 회차가 남은 몫을 다 쓰도록 900→1500(2026-09-08)
const GIVE_UP_HOURS = TCG_GIVE_UP_HOURS;   // 종료 후 이 시간이 지난 건 추측하지 않고 버린다(tcg-config — 2026-12-14 실측으로 30 → 72).
// 마감(종료 + GIVE_UP_HOURS)까지 이 시간 안으로 남은 표본(base)은 다른 것보다 먼저 읽는다 — 2026-10-14.
// 종전엔 게임별로 한 건씩 돌아가며 뽑아서, 한 게임에 마감 임박 표본이 몰려 있어도 덜 급한 다른 게임 표본·여유분과
// 같은 비율로만 읽혔고, 쿼터가 얇은 창에서 그 나머지가 시한을 넘겼다(표본일 기준 base 소실 60일 4,517건 — 2026-10-14 감사).
// 예약을 새로 잡지는 않는다 — 원피스 몫은 그대로고, TCG 가 받은 몫 안에서 읽는 순서만 바꾼다.
const URGENT_HOURS = 8;

/**
 * 이번 회차에 읽을 대기 목록(최대 n건). 순서:
 *   ① 마감 URGENT_HOURS 안의 표본(base) — 게임별로 돌아가며, 게임 안에서는 오래된 것부터
 *   ② 나머지 — 게임별로 돌아가며, 게임 안에서는 표본 먼저·여유분(extra) 뒤, 같은 급은 오래된 것부터(2026-09-03·09-07 규칙)
 * 끝나지 않은 것과 시한(GIVE_UP_HOURS)이 지난 것은 뺀다.
 */
/** 대기 목록에서 이미 원장에 있는 id 를 뺀다(읽을 필요가 없다 — 원장은 id 하나를 한 번만 적는다). */
function dropSettled(pending, ledgerIds) {
  return (pending || []).filter((p) => !ledgerIds.has(p.id));
}

function pickDue(pending, now, n) {
  const giveUp = now - GIVE_UP_HOURS * 3600 * 1000;
  const urgentBefore = now - (GIVE_UP_HOURS - URGENT_HOURS) * 3600 * 1000;   // 이보다 먼저 끝난 것 = 마감 8시간 안
  const ended = (p) => Date.parse(p.end);
  const dueAll = (pending || [])
    .filter((p) => ended(p) < now && ended(p) > giveUp)
    .sort((a, b) => (a.extra ? 1 : 0) - (b.extra ? 1 : 0) || ended(a) - ended(b));
  const urgent = dueAll.filter((p) => !p.extra && ended(p) <= urgentBefore);
  const urgentIds = new Set(urgent.map((p) => p.id));
  const rest = dueAll.filter((p) => !urgentIds.has(p.id));
  const due = [];
  // 게임별로 돌아가며 뽑는다 — 2026-09-03. 오래된 순으로만 자르면 큰 게임(포켓몬·매직)이 회차를 독점해
  // 작은 게임은 0건이 된다(실측 9/3: 포켓몬 250 · 건담 1).
  for (const list of [urgent, rest]) {
    const byGame = new Map();
    for (const p of list) {
      if (!byGame.has(p.g)) byGame.set(p.g, []);
      byGame.get(p.g).push(p);
    }
    while (due.length < n) {
      let took = false;
      for (const queue of byGame.values()) {
        if (!queue.length || due.length >= n) continue;
        due.push(queue.shift());
        took = true;
      }
      if (!took) break;
    }
  }
  return due;
}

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
  return (await r.json()).access_token;
}

async function getItem(tok, id) {
  const u = `https://api.ebay.com/buy/browse/v1/item/${encodeURIComponent(id)}`;
  const r = await fetch(u, { headers: { Authorization: `Bearer ${tok}`, "X-EBAY-C-MARKETPLACE-ID": marketplaceId } });
  if (r.status === 404) return null;          // 사라진 매물 — 결과 없음으로 둔다
  if (!r.ok) throw new Error(`item ${r.status}`);
  return r.json();
}

async function main() {
  if (!fs.existsSync(WATCH)) { console.log(JSON.stringify({ status: "skip", why: "감시 목록 없음" })); return; }
  const watch = JSON.parse(fs.readFileSync(WATCH, "utf8"));
  const now = Date.now();
  // 시한(GIVE_UP_HOURS)이 지난 대기는 쿼터가 없어 정산을 건너뛰는 회차에도 지운다 — 2026-09-07.
  // 종전엔 정산이 실제로 돈 회차에만 지워서, 쿼터가 바닥난 주말에 만료분 6천 건이 파일에 쌓였고
  // 자가치유는 그걸 "대기"로 세어 재실행을 반복했다. 지우는 것은 어차피 못 읽는 건이다(추측 금지).
  {
    const cutoff = now - GIVE_UP_HOURS * 3600 * 1000;
    const kept = watch.pending.filter((p) => Date.parse(p.end) > cutoff);
    if (kept.length !== watch.pending.length) {
      console.log(JSON.stringify({ pruned: watch.pending.length - kept.length, note: "시한 지난 대기 제거" }));
      watch.pending = kept;
      fs.writeFileSync(WATCH, `${JSON.stringify({ ...watch, updated: new Date().toISOString() })}\n`, "utf8");
    }
  }
  // 원피스가 이 창에서 끝나는 건수(감시목록의 실제 개수)·검색·안전 몫을 먼저 남기고, 나머지에서 쓴다.
  // 2026-09-03 정정: 종전엔 검색·안전만 남겨서 TCG 가 회차마다 남은 쿼터의 절반을 가져갔고,
  // 자가치유가 TCG 를 3번 더 돌린 날 원피스 정산 예산이 0 이 됐다. 이 사이트의 주제는 원피스다.
  // drainKey: 창 마지막 회차(06:45 UTC)는 남김 없이 쓴다 — 리셋되면 사라지는 몫이고, 포켓몬 여유분이 기다리고 있다.
  // 스냅샷 몫(tcgSnapshot)도 남긴다 — 2026-10-14. 00:18 UTC 스냅샷이 창 끝 잔여에서 찍히기 때문이다.
  const budget = await settleBudget({ min: MIN_PER_RUN, max: MAX_PER_RUN_CAP, reserveFor: RESERVE_KEYS.TCG, share: 0.5, drainKey: "tcg" });
  if (budget.n <= 0) {
    console.log(JSON.stringify({ status: "ok", settled: 0, pending: watch.pending.length, note: "쿼터 없음 — 건너뜀", budget: budget.note }));
    return;
  }
  // 이미 원장에 있는 대기는 읽지 않고 뺀다 — 2026-12-14. 시한을 넘겨 손으로 다시 읽어 원장에 넣은 건이나 같은 번호로 재등록된 매물이
  // 대기에 남아 있으면 1콜씩 쓰고 나서 아래 중복 방지에서 버려졌다(12/14 재조회분 249건이 그 상태였다).
  fs.mkdirSync(ARCHIVE, { recursive: true });
  const already = new Set();
  for (const f of fs.readdirSync(ARCHIVE).filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n))) {
    for (const s2 of (JSON.parse(fs.readFileSync(path.join(ARCHIVE, f), "utf8")).sales || [])) already.add(s2.id);
  }
  const kept = dropSettled(watch.pending, already);
  const inLedger = watch.pending.length - kept.length;
  watch.pending = kept;
  const due = pickDue(watch.pending, now, budget.n);
  if (!due.length) {
    if (inLedger) fs.writeFileSync(WATCH, `${JSON.stringify({ ...watch, updated: new Date().toISOString() })}\n`, "utf8");
    console.log(JSON.stringify({ status: "ok", settled: 0, pending: watch.pending.length, 이미원장: inLedger }));
    return;
  }

  const tok = await token();
  const byDay = new Map();
  const done = new Set();
  let gone = 0;

  for (const p of due) {
    let it;
    try { it = await getItem(tok, p.id); } catch { continue; }   // 실패는 남겨두고 다음 실행에서 재시도
    // 실제 종료 시각이 아직 미래면 안 끝난 경매 — 종료 시각만 고쳐 다음 회차로 남긴다(2026-11-29, settle-auctions 와 같은 결함).
    if (it && Date.parse(it.itemEndDate) > now) { p.end = new Date(Date.parse(it.itemEndDate)).toISOString(); continue; }
    done.add(p.id);
    if (!it) { gone += 1; continue; }
    const bids = Number.isFinite(it.bidCount) ? it.bidCount : 0;
    // 팔림 판정은 eBay 가 준 판매수량 하나만 믿는다. 입찰이 붙었어도 최저가 미달이면 안 팔린다.
    const soldQty = Number(it.estimatedAvailabilities?.[0]?.estimatedSoldQuantity ?? 0);
    const sold = soldQty > 0;
    const price = Number(it.currentBidPrice?.value);
    const cur = it.currentBidPrice?.currency || null;
    const day = (it.itemEndDate || p.end).slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({
      d: day,
      g: p.g,
      id: p.id,
      sold,
      // 낙찰가는 팔린 건에만 적는다. 유찰에 값이 붙으면 "안 팔린 값"이 시세로 샌다.
      price: sold && Number.isFinite(price) && price > 0 ? price : null,
      currency: sold ? cur : null,
      bids,
      // 제목 — 2026-09-02 추가. Riftbound 최고가($24,000)가 실물인지 검증하려는데 원장에
      // 제목이 없어 숫자만으로는 확인 불가였다(getItem 재조회는 쿼터를 또 쓴다).
      // 하루 1,500건 × ~60자 = 90KB — 검증 가능성의 값으로 싸다. 이미 받아온 응답에서 꺼낼 뿐이다.
      title: (it.title || "").slice(0, 120) || undefined,
      // 남는 쿼터로 더 읽은 여유분(topup-tcg-watch.js · 전 게임 배분). 표본 250 과 나눠 볼 수 있게 남긴다.
      extra: p.extra ? true : undefined,
      // 표본일(UTC) — 감시 목록에 넣은 날(스냅샷·여유분의 seen). 2026-10-14 부터 적는다. 원장 날짜는 종료일이라
      // 표본을 뽑은 날과 1:1 로 맞지 않는다(10/8~10/10 표본의 18~22% 가 다음 날 원장으로 넘어갔다). 다른 시각에 뽑은
      // 날(tcg-series offHour)의 표본을 정확히 빼려면 이 값이 필요하다. 그 전 행은 없다 — 원장은 고치지 않는다.
      seen: typeof p.seen === "string" ? p.seen : undefined,
    });
  }

  // 이미 어느 날짜 파일에든 들어간 id 는 다시 쓰지 않는다(already — 위에서 읽었다). 같은 경매가 두 번 세어지면
  // 낙찰률 분모가 부풀고, append-only 원장이라 되돌릴 수도 없다.
  let written = 0;
  for (const [day, rows] of byDay) {
    const f = path.join(ARCHIVE, `${day}.json`);
    const prev = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : { d: day, sales: [] };
    const have = new Set(prev.sales.map((s) => s.id));
    const add = rows.filter((r) => {
      if (have.has(r.id) || already.has(r.id)) return false;
      already.add(r.id);        // 같은 실행 안에서 두 번 들어오는 것도 막는다(검색어가 겹칠 때 생긴다)
      return true;
    });
    prev.sales = prev.sales.concat(add);
    prev.note = "Settled eBay auctions by game. One file per day, appended only -- a day that has passed is never rewritten. sold comes from eBay's own sold-quantity on the ended listing; price is the winning bid and is left null on unsold listings. Terms of use: https://opboxindex.com/free-data.html#terms";
    fs.writeFileSync(f, `${JSON.stringify(prev)}\n`, "utf8");
    written += add.length;
  }

  const cutoff = now - GIVE_UP_HOURS * 3600 * 1000;
  const pending = watch.pending.filter((p) => !done.has(p.id) && Date.parse(p.end) > cutoff);
  // checkedAt: 정산이 실제로 돈 시각. 자가치유가 "쿼터 창이 열렸는데 이번 창에 정산이 없다"를 이걸로 판단한다
  // (2026-09-03: 창 첫 크론 07:30 UTC 를 GitHub 이 건너뛰었는데 backlog 기준(800건)에 안 걸려 아무도 안 돌렸다).
  fs.writeFileSync(WATCH, `${JSON.stringify({ ...watch, updated: new Date().toISOString(), checkedAt: new Date().toISOString(), pending })}\n`, "utf8");

  const byGame = {};
  for (const rows of byDay.values()) for (const r of rows) {
    byGame[r.g] = byGame[r.g] || [0, 0];
    byGame[r.g][0] += 1; if (r.sold) byGame[r.g][1] += 1;
  }
  console.log(JSON.stringify({
    status: "ok", settled: written, 사라진매물: gone, 이미원장: inLedger, pending: pending.length,
    게임별: Object.fromEntries(Object.entries(byGame).map(([k, [n, s]]) => [k, `${s}/${n}`])),
  }, null, 1));
}

if (require.main === module) main().catch((e) => { console.error(String(e.message || e)); process.exit(1); });

module.exports = { pickDue, dropSettled, GIVE_UP_HOURS, URGENT_HOURS };
