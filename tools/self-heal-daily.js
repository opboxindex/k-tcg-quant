#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { previousDayAssessment } = require("./collection-continuity");
const { buildHealPlan, hasThreeConsecutiveFailures } = require("./self-heal-policy");
const { createGitHubWorkflowClient, ensureWorkflowDispatch } = require("./workflow-dispatch");
const { nextReset } = require("./ebay-budget");
const { TCG_GIVE_UP_HOURS } = require("./tcg-config");

const ROOT = path.resolve(__dirname, "..");
const DAY = 86400000;
const iso = (time) => new Date(time).toISOString().slice(0, 10);
const readJson = (relativePath) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), "utf8")); }
  catch { return null; }
};

/** Reads at most today's and yesterday's append-only archives to find the latest processed row. */
function newestSettlementTime(days) {
  let newest = 0;
  for (const day of days) {
    for (const row of readJson(`data/auction-archive/${day}.json`)?.sales || []) {
      const time = Date.parse(row.settledAt || row.endedAt || 0);
      if (time > newest) newest = time;
    }
    if (newest) break;
  }
  return newest;
}

/** Summarizes due and source-expiry-risk items without mutating the watch ledger. */
// due = 끝났고 **아직 읽을 수 있는**(종료 후 giveUpHours 안) 것만 센다 — 2026-09-07 정정.
// 종전엔 끝난 것을 전부 세어 이미 시한이 지난 포켓몬 여유분 6천 건이 due 에 들어갔고, "대기 800 초과"가
// 항상 참이라 자가치유가 30분마다 TCG 를 다시 쐈다(9/6 실측 56회). 시한을 넘긴 건 lost 로 따로 센다 — 재실행해도 안 돌아온다.
function backlogSummary(pending, nowMs, giveUpHours = 30) {
  let due = 0;
  let urgent = 0;
  let lost = 0;
  let oldestHours = 0;
  for (const row of pending || []) {
    const ended = Date.parse(row.endsAt || row.end || 0);
    if (!ended || ended >= nowMs) continue;
    const ageHours = (nowMs - ended) / 3600000;
    if (ageHours > giveUpHours) { lost += 1; continue; }
    due += 1;
    oldestHours = Math.max(oldestHours, ageHours);
    if (ageHours > giveUpHours - 10) urgent += 1;   // 마감 10시간 안 — 시한 30(원피스)이면 종전과 같은 20시간
  }
  return { due, urgent, lost, oldestHours: Math.round(oldestHours) };
}

// 요청별 쿨다운(분): 그 워크플로의 정상 주기보다 짧게 다시 쏘지 않는다. 결손은 30분 안에 바뀌지 않는다.
// sweep·active·fx 는 산출물 도장(sweptAt·updated·date)이 이미 하루 한 번으로 막는다.
const COOLDOWN_MINUTES = { tcg: 150, auction: 45, search: 90, sweep: 0, active: 360, fx: 360 };

/** Cooldown for one request: today's missing snapshot and the window's first settlement are never throttled. */
// 2026-09-07 07:47 UTC 실측: 창이 열렸는데(07:30 크론 누락) 76분 전 실행이 있다는 이유로 스냅샷을 09:02 까지 미뤘다.
// 오늘 스냅샷(00:15 UTC 이후 — self-heal-policy)·창 첫 정산은 크론 누락을 메우는 바로 그 일이라 쿨다운 대상이 아니다.
// 나머지(밀린 대기·전날 결손)만 쿨다운한다.
function cooldownFor(request, health) {
  if (request.key === "tcg") {
    const window = health.window || {};
    // 창 마감 드레인: 06:17 하트비트가 잡아야 하므로 이력이 있어도 15분만 쉰다(06:45 크론이 오면 그쪽이 또 돈다 — 남은 몫만 쓴다).
    if (Number.isFinite(window.minutesOpen) && window.minutesOpen >= 1380) return 15;
    // 오늘 스냅샷이 쿼터 부족으로 건너뛴 날(snapshotQuotaSkip)은 리셋 전까지 다시 쏴도 같은 결과라 쿨다운을 그대로 둔다 — 2026-10-14 QA.
    const firstRunMissing = (health.tcg?.snapshotToday === false && !health.tcg?.snapshotQuotaSkip)
      || (window.tcgChecked === false && Number.isFinite(window.minutesOpen) && window.minutesOpen > 60);
    if (firstRunMissing) return 0;
  }
  return COOLDOWN_MINUTES[request.key] || 0;
}

/** True when today's (UTC date) snapshot point exists. */
// 기준은 UTC 날짜다 — 2026-10-14 정정. collect-tcg-snapshot 은 UTC 날짜가 바뀐 뒤 첫 실행에서 그날 점을 찍는다.
// 2026-09-07 엔 "창(07:00 리셋) 시작일의 점"도 인정했는데, 그러면 00~07 UTC 동안 전날 점을 오늘 몫으로 쳐서 스냅샷을
// 이유로는 실행을 쏘지 않았다. 그래서 찍는 시각이 크론 지연·백로그 재실행에 좌우돼 60일 중 11일이 표준 시각(00~04 UTC)
// 밖으로 밀렸다. 자가치유는 00:15 UTC 이후 오늘 점이 없으면 바로 쏜다(self-heal-policy) — 하트비트 00:17 → 00:18.
function snapshotOnDay(points, day) {
  return (points || []).some((point) => point?.d === day);
}

/** True when today's snapshot was skipped for lack of eBay quota and the quota has not reset since (data/tcg-watch.json snapshotSkip). */
// 2026-10-14 QA: 쿼터가 모자라 건너뛴 날엔 리셋(07:00 UTC)까지 잔여가 늘지 않는다. 그걸 모르고 하트비트마다 collect-tcg 를
// 쏘면 00:17~07:00 동안 빈 실행이 ~14회 돌고, 크론 자가치유가 01:50·03:50·05:50 실패 메일을 보냈다.
function snapshotQuotaSkip(skip, day, nowMs) {
  return !!skip && skip.d === day && skip.reason === "quota" && Date.parse(skip.reset) > nowMs;
}

/** Builds the filesystem-only health input consumed by the pure policy. */
function inspectArtifacts(now = new Date()) {
  const nowMs = now.getTime();
  const today = iso(nowMs);
  const previousDay = iso(nowMs - DAY);
  const auctionSeries = readJson("data/auction-series.json");
  const tcgSnapshot = readJson("data/tcg-snapshot.json");
  const tcgSeries = readJson("data/tcg-series.json");
  const newest = newestSettlementTime([today, previousDay]);
  const auctionWatch = readJson("data/auction-watch.json");
  const auctionBacklog = backlogSummary(auctionWatch?.pending, nowMs);
  // 감시목록에 "아직 진행 중"인 원피스 경매가 없으면 검색이 안 돌고 있다는 뜻이다 — 2026-09-03.
  // 그 사이 끝나는 경매는 영구히 못 읽는다(9/2·9/3 사고). 정산 backlog 와 별개로 본다.
  let newestEnd = 0;
  let liveWatched = 0;
  for (const row of auctionWatch?.pending || []) {
    const ended = Date.parse(row.endsAt || 0);
    if (!ended) continue;
    if (ended > nowMs) liveWatched += 1;
    if (ended > newestEnd) newestEnd = ended;
  }
  const search = { liveWatched, newestEndMinutes: newestEnd ? Math.round((nowMs - newestEnd) / 60000) : 9999 };
  const tcgWatch = readJson("data/tcg-watch.json");
  const tcgBacklog = backlogSummary(tcgWatch?.pending, nowMs, TCG_GIVE_UP_HOURS);
  // eBay 쿼터 창(07:00 UTC 리셋) 기준으로 "이번 창의 첫 실행이 있었나"를 산출물 도장으로 본다 — 2026-09-03.
  // GitHub 이 창 첫 크론(07:20 전수 검색·07:30 TCG)을 통째로 건너뛰었는데, 종전 기준(오늘 스냅샷 있음·backlog 800)
  // 으로는 정상으로 보여 4,800콜이 놀았다. 크론 실행 이력이 아니라 파일의 도장(sweptAt·checkedAt)을 믿는다.
  const windowStart = nextReset(nowMs) - DAY;
  const window = {
    minutesOpen: Math.round((nowMs - windowStart) / 60000),
    opSwept: Date.parse(readJson("data/auction-market.json")?.sweptAt || 0) >= windowStart,
    tcgChecked: Date.parse(tcgWatch?.checkedAt || 0) >= windowStart,
  };
  // known-gaps.json 에 등록된 영구 공백은 previous.known 으로 빠진다 — 재실행해도 돌아오지 않으므로 경고·dispatch 대상이 아니다.
  const previous = previousDayAssessment({ auctionSeries, tcgSnapshot, tcgSeries, day: previousDay, requirePresence: true, root: ROOT });
  return {
    now: now.toISOString(),
    today,
    previousDay,
    search,
    window,
    auction: { staleMinutes: newest ? Math.round((nowMs - newest) / 60000) : 9999, ...auctionBacklog },
    tcg: { snapshotToday: snapshotOnDay(tcgSnapshot?.points, today), snapshotQuotaSkip: snapshotQuotaSkip(tcgWatch?.snapshotSkip, today, nowMs), ...tcgBacklog },
    // 매일 갱신만 쓰는 도장(공급 시계열 updated)으로 본다 — 감사 파일 updated 는 주간 워크플로·수동 복구도 찍는다(2026-12-14 하루 누락).
    activeListingsFresh: String(readJson("data/supply-series.json")?.updated || "").slice(0, 10) === today,
    // fx.json 의 date 는 ECB 고시일(영업일 14:15 UTC 발표, 주말·공휴일 없음)이라 "오늘"과 같을 수 없는 날이 대부분이다.
    // 종전 기준(date === today)은 매 회차 update-fx 를 다시 쏘게 했다(30분 하트비트면 하루 48번). 4일 안이면 신선하다.
    fxFresh: Date.parse(String(readJson("data/fx.json")?.date || "")) >= nowMs - 4 * DAY,
    previousDayProblems: previous.problems,
    previousDayKnown: previous.known,
    previousDayRecovery: previous.recovery,
  };
}

/** Records a secret-free execution summary for the Actions run page. */
function recordSummary(plan, results, alerts) {
  const lines = ["### Self-heal result", "", `- Requests: ${plan.requests.length}`, `- Alerts: ${alerts.length}`];
  for (const result of results) lines.push(`- ${result.workflow}: ${result.status}`);
  for (const alert of alerts) lines.push(`- ALERT: ${alert}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`, "utf8");
}

async function main() {
  const health = inspectArtifacts();
  const plan = buildHealPlan(health);
  const alerts = [...plan.alerts];
  const results = [];

  console.log(JSON.stringify({ health, plan }, null, 2));
  if (process.argv.includes("--dry-run")) return;

  if (plan.requests.length) {
    const client = createGitHubWorkflowClient({ token: process.env.GH_TOKEN, repository: process.env.GITHUB_REPOSITORY });
    for (const request of plan.requests) {
      try {
        const result = await ensureWorkflowDispatch({
          workflow: request.workflow,
          cooldownMinutes: cooldownFor(request, health),
          listRuns: () => client.listRuns(request.workflow),
          send: () => client.dispatch(request.workflow, request.inputs),
        });
        results.push({ workflow: request.workflow, status: result.status });
        if (hasThreeConsecutiveFailures(result.runs)) {
          alerts.push(`${request.workflow} 최근 완료 실행 3회가 연속 실패했습니다`);
        }
      } catch (error) {
        results.push({ workflow: request.workflow, status: "failed" });
        alerts.push(`${request.workflow} 재실행 요청이 3회 모두 실패했습니다: ${error.message}`);
      }
    }
  }

  const uniqueAlerts = [...new Set(alerts)];
  for (const alert of uniqueAlerts) console.error(`::error::${alert}`);
  recordSummary(plan, results, uniqueAlerts);
  console.log(JSON.stringify({ selfHeal: uniqueAlerts.length ? "ALERT" : "OK", results, alerts: uniqueAlerts }));
  // SELF_HEAL_ALERT=false 는 로컬 PC 하트비트(30분마다 dispatch)용 — 같은 경고를 30분마다 실패 메일로 보내지 않는다.
  // 크론이 부른 실행은 기본(true)이라 그대로 실패 처리되어 메일이 간다.
  // 실패 메일은 지금 손댈 수 있는 경고만 — 2026-09-08. "직전 완료일 부족/부분수집"은 이미 지난 일이라(소급 불가) 매 회차 메일로
  // 반복해 봐야 받는 사람만 지친다(하루 3통). 그 메모는 요약에 남고, collect-status 와 아침 점검이 짚는다.
  const actionable = uniqueAlerts.filter((a) => !/일별 —/.test(a));
  if (actionable.length && process.env.SELF_HEAL_ALERT !== "false") process.exitCode = 1;
}

if (require.main === module) main().catch((error) => {
  console.error(`::error::self-heal crashed: ${error.stack || error.message}`);
  process.exit(1);
});

module.exports = { backlogSummary, inspectArtifacts, newestSettlementTime, recordSummary, COOLDOWN_MINUTES, snapshotOnDay, snapshotQuotaSkip, cooldownFor };
