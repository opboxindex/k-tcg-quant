// 배송비를 모르는 매물이 $0 으로 되살아나지 않는다 · 최저 매물은 상품 조회로 확정한 총액으로 고른다 — 2026-12-30.
const assert = require("node:assert/strict");
const { US_BUYER, usShipping, usTotal, landedCost, pickLowest } = require("./ebay-total");
const item = (shippingOptions, price = { value: "210.00", currency: "USD" }) => ({ price, shippingOptions });
const cost = (value, currency = "USD") => [{ shippingCost: { value, currency } }];

assert.equal(usTotal(item(cost("5.13"))), 215.13, "계산 배송비를 더한다");
assert.equal(usTotal(item(cost("0.00"))), 210, "무료배송은 가격 그대로");
assert.equal(usShipping(item(cost("0.00"))), 0);
for (const [why, options] of [
  ["배송 칸 없음", undefined], ["빈 목록", []], ["금액 없는 계산 배송", [{ shippingCostType: "CALCULATED" }]],
  ["빈 문자열", cost("")], ["숫자 아님", cost("bad")], ["음수", cost("-1")], ["통화 다름", cost("5", "JPY")],
]) {
  assert.equal(usShipping(item(options)), null, why);
  assert.equal(usTotal(item(options)), null, `${why} → 총액 없음`);
  assert.equal(landedCost(item(options)), null, `${why} → 확정 금액 없음`);
}
assert.equal(usTotal(item(cost("5"), { value: "bad", currency: "USD" })), null, "가격을 모르면 총액 없음");
assert.equal(usTotal(null), null);
assert.match(decodeURIComponent(US_BUYER["X-EBAY-C-ENDUSERCTX"]), /country=US,zip=\d{5}$/);

// 실제 매물(OP-04 영문판, 영국 발송, 12/30): 429.93 + 배송 42.29 + 수입 부담금 54.49
const withImport = (price, ship, imp) => ({ price: { value: String(price), currency: "USD" }, shippingOptions: [{ shippingCost: { value: String(ship), currency: "USD" }, ...(imp == null ? {} : { importCharges: { value: String(imp), currency: "USD" } }) }] });
assert.deepEqual(landedCost(withImport(429.93, 42.29, 54.49)), { price: 429.93, shipping: 42.29, importCharges: 54.49, total: 526.71, currency: "USD" });
assert.equal("importCharges" in landedCost(withImport(100, 0)), false, "부담금이 없으면 칸도 없다");

(async () => {
  const items = { uk: withImport(429.93, 42.29, 54.49), us: withImport(499, 0), far: withImport(600, 0), pr: { price: { value: "220", currency: "USD" } } };
  const cand = (id, total) => ({ total, currency: "USD", raw: { itemId: id } });
  const calls = [];
  const getItem = async (id) => { calls.push(id); return items[id] || null; };
  const best = await pickLowest([cand("pr", 232.75), cand("gone", 300), cand("uk", 472.22), cand("us", 499), cand("far", 600)], { getItem });
  assert.equal(best.raw.itemId, "us", "부담금을 더하면 미국 매물이 더 싸다 · 배송비가 안 나오는 매물과 끝난 매물은 건너뛴다");
  assert.equal(best.total, 499);
  assert.deepEqual(calls, ["pr", "gone", "uk", "us"], "남은 후보가 더 비싸면 조회를 멈춘다");
  assert.equal(await pickLowest([cand("pr", 1), cand("gone", 2), cand("us", 499)], { getItem, maxLookups: 2 }), null, "상한 안에 확정된 매물이 없으면 숨긴다");
  assert.equal(await pickLowest([cand("us", 499)], { getItem, accept: () => null }), null, "accept 가 거절하면 고르지 않는다");
  assert.equal(await pickLowest([], { getItem }), null);
  console.log("ebay total: 배송비 모름 = 총액 없음 · 확정 최저가 OK");
})().catch((e) => { console.error(e); process.exit(1); });
