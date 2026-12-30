#!/usr/bin/env node

const assert = require("node:assert/strict");
const { isExcludedEbaySellerOrLocation, isJapaneseSealedBoosterBoxTitle } = require("./ebay-listing-filters");
const path = require("node:path");
const { isPsa10JapaneseCardListing, setCodeFromText, editionVerdict, loadEditionIndex, characterMatches, colorConflict } = require("./ebay-psa10-listing-filter");

assert.equal(
  isJapaneseSealedBoosterBoxTitle("Sealed Japanese EB-02 Anime 25th Collection Booster Box [US Seller] One Piece", "EB-02"),
  true,
);

assert.equal(
  isExcludedEbaySellerOrLocation({
    itemLocation: { country: "US" },
    seller: { username: "jindoutian" },
  }),
  true,
);

assert.equal(
  isExcludedEbaySellerOrLocation({
    itemLocation: { country: "CN" },
    seller: { username: "example_cards" },
  }),
  true,
);

assert.equal(
  isExcludedEbaySellerOrLocation({
    itemLocation: { country: "US", city: "Shenzhen" },
    seller: { username: "example_cards" },
  }),
  true,
);

assert.equal(
  isExcludedEbaySellerOrLocation({
    itemLocation: { country: "US", city: "Dallas" },
    seller: { username: "trusted_tcg" },
  }),
  false,
);

const treasureRare = { number: "OP07-109", name: "Monkey D. Luffy TR", rarity: "TR" };
assert.equal(
  isPsa10JapaneseCardListing(
    { title: "PSA 10 JAPANESE MONKEY D. LUFFY ONE PIECE OP07-109", country: "US" },
    "OP-08",
    treasureRare,
  ),
  false,
  "Treasure Rare must not match a number-only base-card listing",
);
assert.equal(
  isPsa10JapaneseCardListing(
    { title: "2024 ONE PIECE OP07-109 MONKEY D. LUFFY TREASURE RARE JAPANESE PSA 10", country: "US" },
    "OP-08",
    treasureRare,
  ),
  true,
  "Treasure Rare listing with an explicit variant signal should pass",
);
assert.equal(
  isPsa10JapaneseCardListing(
    { title: "2024 ONE PIECE OP07-109 MONKEY D. LUFFY TR JAPANESE PSA 10", country: "US" },
    "OP-08",
    { number: "OP07-109", name: "Monkey D. Luffy", rarity: "SR" },
  ),
  false,
  "A base card must not match an explicitly named Treasure Rare listing",
);

// 교차세트 오매칭(2026-07-22 실사고): PRB-01 재판 알트아트가 OP-01 원본에 물림.
// Set 속성으로 세트코드를 뽑아 카드 세트와 다르면 걸러야 한다. 판본 판정 전체(세트명·연도·형제 카드)는 test-psa10-edition.js.
assert.equal(setCodeFromText("ONE PIECE PRB01-PREMIUM BOOSTER -ONE PIECE CARD THE BEST-"), "PRB-01");
assert.equal(setCodeFromText("ONE PIECE OP01-ROMANCE DAWN"), "OP-01");
assert.equal(setCodeFromText("Pokemon nonsense"), null);
const editionIndex = loadEditionIndex(path.join(__dirname, ".."));
const op01Shanks = { number: "OP01-120", name: "Shanks Parallel" };
const plainTitle = "PSA 10 Shanks OP01-120 SEC Parallel Japanese One Piece";
assert.equal(
  editionVerdict({ title: plainTitle, setAspect: "ONE PIECE PRB01-PREMIUM BOOSTER -ONE PIECE CARD THE BEST-" }, "OP-01", op01Shanks, editionIndex).verdict,
  "conflict",
  "PRB-01 reprint listing must be flagged as a set mismatch for an OP-01 card",
);
assert.equal(
  editionVerdict({ title: plainTitle, setAspect: "ONE PIECE OP01-ROMANCE DAWN" }, "OP-01", op01Shanks, editionIndex).verdict,
  "match",
  "A matching OP-01 Set aspect must not be flagged",
);
assert.equal(
  editionVerdict({ title: plainTitle, setAspect: null }, "OP-01", op01Shanks, editionIndex).verdict,
  "unknown",
  "Missing Set aspect is not a conflict (the caller decides by PRB/sibling rules)",
);

// 캐릭터명 불일치(2026-07-22 실사고): Luffy 카드에 Perona 매물이 물림.
assert.equal(characterMatches("PSA 10 Perona Leader Parallel EB02-010 One Piece Anime 25th Gold", { name: "Monkey D. Luffy 010 Alternate Art" }), false, "Luffy 카드에 Perona 매물 → 거부");
assert.equal(characterMatches("PSA 10 Monkey D. Luffy SEC OP05-119 Japanese Gem Mint", { name: "Monkey D. Luffy" }), true, "Luffy 카드에 Luffy 매물 → 통과");
assert.equal(characterMatches("2024 One Piece Rob Lucci OP09-093 Special Alt Art PSA 10", { name: "Marshall D. Teach SP Silver" }), false, "Teach 카드에 Rob Lucci 매물 → 거부");

// 색상 하위변형 충돌: gold↔silver 직접충돌, red/gold-letters(별도 프리미엄) vs 무색 카드.
assert.equal(colorConflict("PSA 10 Luffy Silver OP05-119 SEC", { name: "Monkey D. Luffy 119 SP Gold" }), true, "카드 gold ↔ 매물 silver → 충돌");
assert.equal(colorConflict("PSA 10 Sabo SEC Red Comic Parallel OP13-120", { name: "Sabo 120 Super Alternate Art" }), true, "무색 카드에 Red 매물 → 충돌");
assert.equal(colorConflict("PSA10 Tony Tony Chopper OP08-001 Leader Parallel Gold Letters EB02", { name: "Tony TonyChopper 001 Parallel" }), true, "무색 카드에 Gold Letters 매물 → 충돌");
// 정상(오탐 방지): Gold Stamped Signature 카드에 색 미표기 서명 매물, Silver 포일 SP 는 유지.
assert.equal(colorConflict("PSA 10 Monkey D. Luffy ST01-012 Eiichiro Oda Signature", { name: "Monkey D. Luffy 012 Alternate Art Gold Stamped Signature" }), false, "카드 gold·매물 무색(서명) → 오탐 금지");
assert.equal(colorConflict("PSA 10 Buggy OP09-051 R Silver SP Alt Art", { name: "Buggy OP09 051 SP" }), false, "무색 카드에 Silver 포일 SP → 오탐 금지");

// 2026-12-30: 'Marshall' 의 ars·'Straw Hat' 의 raw 는 등급사·생카드 표시가 아니다. 진짜 ARS·raw 는 그대로 막는다.
const teachManga = { number: "OP09-093", name: "Marshall D. Teach 093 Manga" };
const jp = (title) => ({ title, country: "JP" });
assert.equal(isPsa10JapaneseCardListing(jp("PSA 10 Marshall D. Teach Manga Alt Art One Piece Card Japanese OP09-093"), "OP-09", teachManga), true, "Marshall 매물이 통과한다");
assert.equal(isPsa10JapaneseCardListing(jp("PSA 10 Straw Hat Luffy OP05-119 Manga One Piece Japanese"), "OP-05", { number: "OP05-119", name: "Monkey D. Luffy 119 Manga" }), true, "Straw Hat 매물이 통과한다");
for (const bad of ["ARS10 not PSA 10 Marshall D. Teach Manga One Piece Japanese OP09-093", "Raw PSA 10? Marshall D. Teach Manga One Piece Japanese OP09-093"])
  assert.equal(isPsa10JapaneseCardListing(jp(bad), "OP-09", teachManga), false, bad);
// 금·은 판에는 그 색을 적은 매물만 — 현상수배 SP 가 은색 카드 값이 됐다.
const teachSilver = { number: "OP09-093", name: "Marshall D. Teach SP Silver" }, teachGold = { number: "OP09-093", name: "Marshall D. Teach SP Gold" };
assert.equal(isPsa10JapaneseCardListing(jp("One Piece Teach SR SP Wanted Poster OP09-093 PSA 10 Gem Mint Japanese #2a1e"), "OP-12", teachSilver), false, "현상수배 SP ≠ 은색");
assert.equal(isPsa10JapaneseCardListing(jp("PSA 10 Buggy Wanted Poster SP OP09-051 Emperors in the New World One Piece JP"), "OP-14", { number: "OP09-051", name: "Buggy OP09 051 SP Silver" }), false);
const silverTitle = "PSA10 Teach OP09-093 3rd Anniversary Special Card Silver Parallel One Piece Card";
assert.equal(isPsa10JapaneseCardListing(jp(silverTitle), "OP-12", teachSilver), true, "3주년 은색 매물 = 은색 카드");
assert.equal(isPsa10JapaneseCardListing(jp(silverTitle), "OP-12", teachGold), false, "은색 매물 ≠ 금색 카드");
const goldTitle = "PSA 10 Marshall D. Teach Gold SP 3rd Anniversary One Piece JP Card [OP09-093]";
assert.equal(isPsa10JapaneseCardListing(jp(goldTitle), "OP-12", teachGold), true, "3주년 금색 매물 = 금색 카드");
assert.equal(isPsa10JapaneseCardListing(jp(goldTitle), "OP-12", teachSilver), false, "금색 매물 ≠ 은색 카드");
assert.equal(isPsa10JapaneseCardListing(jp("PSA 10 One Piece Ace SP ST15-005 3rd Anniversary Set Japanese"), "OP-16", { number: "ST15-005", name: "Portgas D. Ace SP" }), false, "색 없는 카드의 기념판은 그대로 막는다");

console.log("eBay listing filter tests passed");
