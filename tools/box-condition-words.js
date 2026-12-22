// 묶음·파손 단어 — 밀봉 단품 박스 시세에 넣지 않는 판매. 적재(box-sold-ingest)와 원장 교정(repair-box-ledger)이 같이 쓴다. 2026-12-22.
// - "[10 set]"·"2set": N박스 묶음이 1박스로 적재돼 개당가가 N배로 찍혔다(EB-05 일본판 $880~$1,251, OP-18 일본판 $686~$699).
// - "Damage(d)"·"Dented": 파손 박스 — 밀봉 정상품 시세가 아니다. "no rips or dents" 처럼 부정하는 말은 걸지 않는다.
// 걸지 않는 것(2026-12-22 원장으로 확인): "No Shrink"·"Tape Cut" 일본판은 같은 기간 시장 중앙값과 값이 같았다(EB-05 $100 대 $99, OP-18 $77 대 $77).
// 영문판은 반다이가 수축필름 없이 출고한다("Unsealed by Bandai" 가 정상) — unsealed·no shrink 로 거르면 정상 판매를 버린다.
const CONDITION = /\bdamage[ds]?\b|(?<!\bno\b[^,.|()]{0,20})\bdent(?:ed|s)?\b/i;
const MULTI_SET = /\[\s*\d+\s*sets?\s*\]|\b(?:[2-9]|[1-9]\d)\s*sets?\b/i;

function conditionDrop(title) {
  const t = String(title || "");
  if (MULTI_SET.test(t)) return "multi-set";
  if (CONDITION.test(t)) return "condition";
  return null;
}

if (require.main === module) {
  const assert = require("node:assert");
  const cases = [
    ["ONE PIECE Card Game OP-18 The Dominance of God Booster Box Japanese Tape Cut", null],
    ["Heroines Edition Vol.2 EB-05 Extra Booster Box ONE PIECE Card Japanese No Shrink", null],
    ["One Piece: The Dominance of God (OP-18) Booster Box Unsealed By Bandai", null],
    ["One Piece TCG OP08 Booster Box Two Legends English Factory Sealed No Rips", null],
    ["One Piece TCG: OP-17 Booster Box | Brand New & Sealed, no rips or dents. English", null],
    ["OP-11 A Fist of Divine Speed Booster Box English Sealed - Corner dent", "condition"],
    ["One Piece OP-17 Booster Box Sealed *Damage*", "condition"],
    ["PSL[10 set] Heroines Edition Vol.2 Extra Booster Box ONE PIECE Japanese EB-05", "multi-set"],
    ["[10set] The Dominance of God Booster Box One Piece Card Japanese OP18 Sealed", "multi-set"],
    ["One Piece TCG Paramount War OP-02 Japanese Booster Box  2set unopened tape NEW", "multi-set"],
    ["One Piece OP-05 Awakening of the New Era Booster Box Japanese Sealed", null],
    ["One Piece The Best Vol 2 Premium Booster Box English Sealed PRB-02", null],
  ];
  for (const [t, want] of cases) assert.strictEqual(conditionDrop(t), want, t);
  console.log(`box-condition-words: ${cases.length} cases ok`);
}

module.exports = { conditionDrop, CONDITION, MULTI_SET };
