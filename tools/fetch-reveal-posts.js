#!/usr/bin/env node
// 발매 전 공개 카드(반다이 공식 X @ONEPIECE_tcg "<코드>カード紹介") 모으기 — 2026-12-24 EB-06 25장에서 만든 절차를 도구로.
//   X 는 로그아웃이면 검색이 막혀서, 야후 실시간 검색(공개)으로 게시물 id·글·이미지 주소를 찾는다.
//   번호·레어도·색은 글에 없고 카드 이미지에만 있다 → 모아 보기 이미지(sheet-N.png)를 만들어 사람이(또는 Claude 가) 읽는다.
//
// ① 찾기:  node tools/fetch-reveal-posts.js --code EB-06 --dir <작업 폴더>
//          → 아직 표에 없는 게시물만 <dir>/posts.json · img/<id>.jpg · sheet-N.png, 화면에 "#n id 날짜 종류 이름".
// ② 읽기:  sheet 를 보고 <dir>/reads.json = { "<게시물 id>": ["EB06-001", "Red/Black", "L"], ... } (번호·색·레어도)
// ③ 넣기:  node tools/fetch-reveal-posts.js --code EB-06 --dir <작업 폴더> --apply --checked 2026-12-31
//          → data/upcoming-set-pages.json 의 revealedCards 에 합치고, "Is the <코드> card list out?" FAQ 를 다시 쓴다.
//          --checked = 그날 반다이 JP·EN 상품 페이지와 카드 리스트를 다시 읽은 날(확인일 문구·modified 를 그 날로 바꾼다 — 안 읽었으면 쓰지 말 것).
// 영어 이름 = 반다이 영문 카드 리스트(data/official-cardlist.json)에서 같은 일본어 이름의 영어 이름이 하나일 때만. 없으면 빈칸.
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const CODE = arg("--code"), DIR = arg("--dir");
if (!/^(?:OP|EB|PRB|PEB)-\d{2}$/.test(CODE || "") || !DIR) { console.error("사용: --code EB-06 --dir <폴더> [--apply --checked YYYY-MM-DD]"); process.exit(2); }
const UP_FILE = path.join(ROOT, "data", "upcoming-set-pages.json");
const TYPES = { リーダー: "Leader", キャラクター: "Character", イベント: "Event", ステージ: "Stage" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const long = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
const jstDay = (unix) => new Date(unix * 1000 + 9 * 3600e3).toISOString().slice(0, 10);
// 글 → [종류, 이름]. 이름이 링크로 바뀐 글(2026-12-21 「Mr.ストア」→ t.co)은 null — 이미지에서 읽어 reads.json 4번째 칸에 쓴다.
function parseText(text) {
  const m = String(text).match(/今回は(リーダー|キャラクター|イベント|ステージ)カード「(.+?)」です/);
  if (!m) return [null, null];
  return [TYPES[m[1]], /https?:|t\.co\//.test(m[2]) ? null : m[2]];
}
console.assert(JSON.stringify(parseText("今回はキャラクターカード「クリーク」です。")) === '["Character","クリーク"]', "parseText");
console.assert(parseText("今回はキャラクターカード「https://t.co/x」です")[1] === null, "parseText link");
console.assert(jstDay(1798077600) === "2026-12-24", "jstDay");

const page = () => { const j = JSON.parse(fs.readFileSync(UP_FILE, "utf8")); const p = j.pages.find((x) => x.code === CODE); if (!p) throw new Error(`${CODE} 가 upcoming-set-pages.json 에 없다`); return [j, p]; };
const idOf = (src) => (String(src).match(/status\/(\d+)/) || [])[1];

async function find() {
  const [, p] = page();
  const have = new Set((p.revealedCards || []).map((c) => idOf(c.source)));
  const q = encodeURIComponent(`${CODE}カード紹介 ID:ONEPIECE_tcg`);
  const html = await (await fetch(`https://search.yahoo.co.jp/realtime/search?p=${q}&ei=UTF-8`, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36" } })).text();
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("야후 실시간 검색 응답 모양이 바뀌었다(__NEXT_DATA__ 없음)");
  const entries = JSON.parse(m[1]).props.pageProps.pageData.timeline.entry || [];
  const posts = entries.filter((e) => e.screenName === "ONEPIECE_tcg" && /カード紹介/.test(e.displayText || "") && !have.has(String(e.id)))
    .map((e) => { const [type, jp] = parseText(String(e.displayText).replace(/\tSTART\t|\tEND\t| ?START | END ?/g, ""));
      return { id: String(e.id), date: jstDay(e.createdAt), type, jp, image: ((e.media || [])[0] || {}).item ? e.media[0].item.mediaUrl : null }; })
    .sort((a, b) => a.date.localeCompare(b.date));
  fs.mkdirSync(path.join(DIR, "img"), { recursive: true });
  fs.writeFileSync(path.join(DIR, "posts.json"), JSON.stringify(posts, null, 1));
  const sharp = require("sharp");
  const rows = [];
  for (const [i, o] of posts.entries()) {
    if (!o.image) throw new Error(`${o.id}: 이미지 없음`);
    const file = path.join(DIR, "img", `${o.id}.jpg`);
    fs.writeFileSync(file, Buffer.from(await (await fetch(o.image)).arrayBuffer()));
    // 900×1200 공식 이미지 — 카드 전체 축소 + 아래 띠(종류·이름·번호·레어도) 원래 크기. 위치는 12-24 EB-06 25장에서 맞췄다.
    const thumb = await sharp(file).extract({ left: 150, top: 125, width: 600, height: 820 }).resize(210, 287).toBuffer();
    const strip = await sharp(file).extract({ left: 165, top: 795, width: 580, height: 140 }).toBuffer();
    const label = Buffer.from(`<svg width="580" height="30"><text x="2" y="20" font-size="16" font-family="sans-serif">#${i + 1} ${o.date} id ${o.id}</text></svg>`);
    rows.push(await sharp({ create: { width: 800, height: 290, channels: 3, background: "#fff" } })
      .composite([{ input: thumb, left: 0, top: 0 }, { input: strip, left: 220, top: 10 }, { input: label, left: 220, top: 160 }]).png().toBuffer());
    console.log(`#${i + 1} ${o.id} ${o.date} ${o.type || "?"} ${o.jp || "(이름 이미지에서)"}`);
  }
  for (let s = 0; s < rows.length; s += 5) {
    const chunk = rows.slice(s, s + 5);
    await sharp({ create: { width: 800, height: 290 * chunk.length, channels: 3, background: "#fff" } })
      .composite(chunk.map((b, k) => ({ input: b, left: 0, top: 290 * k }))).png().toFile(path.join(DIR, `sheet-${s / 5 + 1}.png`));
  }
  console.log(`새 게시물 ${posts.length}건 (표에 이미 ${have.size}건)${posts.length ? ` — ${DIR}/sheet-*.png 를 읽어 reads.json 을 쓴다` : ""}`);
}

function apply() {
  const checked = arg("--checked");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checked || "")) throw new Error("--checked YYYY-MM-DD(반다이 페이지를 다시 읽은 날)가 필요하다");
  const posts = JSON.parse(fs.readFileSync(path.join(DIR, "posts.json"), "utf8"));
  const reads = JSON.parse(fs.readFileSync(path.join(DIR, "reads.json"), "utf8"));
  const cl = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "official-cardlist.json"), "utf8"));
  const enOf = {};
  for (const id of Object.keys(cl.jp.cards)) { const e = cl.en.cards[id]; if (e) (enOf[cl.jp.cards[id].name] = enOf[cl.jp.cards[id].name] || new Set()).add(e.name); }
  const [j, p] = page();
  const prefix = CODE.replace("-", "");
  const add = posts.map((o) => {
    const r = reads[o.id]; if (!r) throw new Error(`${o.id}: reads.json 에 없다(번호·색·레어도)`);
    const [no, color, rarity, jpFix] = r; const jp = jpFix || o.jp;
    if (!new RegExp(`^${prefix}-\\d{3}$`).test(no)) throw new Error(`${o.id}: 번호 ${no}`);
    if (!jp || !o.type) throw new Error(`${o.id}: 이름·종류`);
    const ens = [...(enOf[jp] || [])];
    return { no, jp, en: ens.length === 1 ? ens[0] : "", type: o.type, color, rarity, date: o.date, source: `https://x.com/ONEPIECE_tcg/status/${o.id}` };
  });
  const all = [...(p.revealedCards || []), ...add].sort((a, b) => a.no.localeCompare(b.no));
  const nos = all.map((c) => c.no); if (new Set(nos).size !== nos.length) throw new Error("번호 중복");
  const oldLong = long(p.modified), newLong = long(checked);
  const bump = (s) => s.split(oldLong).join(newLong);
  p.modified = checked; p.eyebrow = bump(p.eyebrow); p.sourceHtml = bump(p.sourceHtml); p.revealedCardsSourceHtml = bump(p.revealedCardsSourceHtml || "");
  p.facts = p.facts.map(([k, v]) => [k, bump(v)]); p.faq = p.faq.map(([q, a]) => [q, bump(a)]);
  const dates = all.map((c) => c.date).sort(), lead = all.filter((c) => c.type === "Leader"), sr = all.filter((c) => c.rarity === "SR");
  p.revealedCardsSourceHtml = p.revealedCardsSourceHtml.replace(/posts, [A-Z][a-z]+ \d{1,2}(?:, \d{4})? – [A-Z][a-z]+ \d{1,2}, \d{4}/, `posts, ${long(dates[0]).replace(/, \d{4}$/, dates[0].slice(0, 4) === dates.at(-1).slice(0, 4) ? "" : "$&")} – ${long(dates.at(-1))}`);
  const q = `Is the ${CODE} card list out?`;
  const a = `Bandai's official ${CODE} card list is not published yet (checked ${newLong}). Bandai's official X account has revealed ${all.length} ${CODE} cards between ${long(dates[0]).replace(/, \d{4}$/, "")} and ${long(dates.at(-1))}${lead.length ? ` — the leader ${lead.map((c) => `${c.no} ${c.en || c.jp} (${c.color.toLowerCase()})`).join(", ")}` : ""}${sr.length ? ` and ${sr.length} SR characters: ${sr.map((c) => c.en || c.jp).join(", ")}` : ""}. All ${all.length} are in the revealed-cards table on this page.`;
  const at = p.faq.findIndex(([x]) => x === q);
  if (at >= 0) p.faq[at] = [q, a]; else p.faq.splice(1, 0, [q, a]);
  p.revealedCards = all; j.updated = checked;
  fs.writeFileSync(UP_FILE, JSON.stringify(j, null, 2) + "\n");
  console.log(`${CODE} 공개 카드 ${all.length}장(+${add.length}) · modified ${checked} — 이어서 node tools/build.js → guard → ship`);
}

(process.argv.includes("--apply") ? Promise.resolve().then(apply) : find()).catch((e) => { console.error(e.message); process.exit(1); });
