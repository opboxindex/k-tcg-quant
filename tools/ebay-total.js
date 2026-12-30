// 매물 총액(가격 + 미국 배송비 + 수입 부담금) — 진행 매물 수집기 5개가 같이 쓴다. 2026-12-30.
//
// 왜: 수집기마다 `Number(shippingCost?.value || 0)` 로 배송비를 읽어, 배송비를 모르는 매물이 $0(무료배송)이 됐다.
//     eBay 는 구매자 위치를 안 주면 지역별 계산 배송(CALCULATED)의 금액을 비워 보낸다. 12/30 대조: 화면에 나가던 박스 최저 매물
//     48개 중 19개가 배송비 $6.77~60.25 를 뺀 값이었다(OP-05 영문판 +60.25, 홈 특가 OP-01 영문판 'free shipping' → 실제 +12.62).
// 어떻게:
//   ① 검색 요청에 US_BUYER 머리글을 붙인다 — 추가 호출 없이 계산 배송비가 온다(4세트 66건 중 모름 35 → 0).
//   ② 그래도 모르면 총액은 null 이다. 0 으로 바꾸지 않는다 — 최저 매물 후보에서 빠진다(가격은 추측하지 않는다).
//   ③ 내보내기 전에 싼 순서로 상품을 하나씩 조회해 확정한다(pickLowest). 수입 부담금(importCharges)은 검색 응답에 없고 상품 조회에만 있다 —
//      영국·캐나다 매물 5개가 $14.96~58.22 싸게 보였다. 상품 조회에서 배송비가 안 나오는 매물(푸에르토리코 발송 OP-15)도 여기서 빠진다.
const { parseShipping } = require("./auction-fields");

// 배송비 기준지 = 뉴욕(10001). 한 곳으로 고정해야 날짜끼리 비교된다.
const US_BUYER = Object.freeze({ "X-EBAY-C-ENDUSERCTX": "contextualLocation=country%3DUS%2Czip%3D10001" });

/** 미국 배송비(가격과 같은 통화). 무료배송 0, 모르거나 통화가 다르면 null. */
function usShipping(item) {
  const cost = item?.shippingOptions?.[0]?.shippingCost;
  const shipping = item ? parseShipping(item) : null;
  if (shipping == null || cost.value === "" || shipping < 0) return null;
  const cur = item.price?.currency || item.currentBidPrice?.currency;
  return cost.currency && cur && cost.currency !== cur ? null : shipping;
}

/** 가격 + 미국 배송비(검색 응답용). 어느 한쪽이라도 모르면 null. */
function usTotal(item) {
  const price = Number(item?.price?.value), shipping = usShipping(item);
  return Number.isFinite(price) && price > 0 && shipping != null ? Number((price + shipping).toFixed(2)) : null;
}

/** 상품 조회 한 건의 확정 금액. 수입 부담금은 있을 때만 importCharges 로 남긴다. 모르면 null. */
function landedCost(item) {
  const base = usTotal(item);
  if (base == null) return null;
  const imp = item.shippingOptions[0].importCharges;
  const charges = imp ? Number(imp.value) : 0;
  if (!Number.isFinite(charges) || charges < 0 || (imp?.currency && imp.currency !== item.price.currency)) return null;
  return {
    price: Number(item.price.value), shipping: usShipping(item), ...(charges ? { importCharges: charges } : {}),
    total: Number((base + charges).toFixed(2)), currency: item.price.currency,
  };
}

/** 상품 한 건 조회. 끝났거나 없는 상품은 null, 한도·서버 오류는 두 번 더 해 보고 던진다. */
async function fetchItem(token, itemId, marketplaceId = "EBAY_US") {
  for (let attempt = 1; ; attempt += 1) {
    let status = 0;
    try {
      const r = await fetch(`https://api.ebay.com/buy/browse/v1/item/${encodeURIComponent(itemId)}`, {
        headers: { Authorization: `Bearer ${token}`, "X-EBAY-C-MARKETPLACE-ID": marketplaceId, ...US_BUYER },
      });
      if (r.ok) return await r.json();
      status = r.status;
      if (status >= 400 && status < 500 && status !== 429) return null;
    } catch {}
    if (attempt === 3) throw new Error(`Browse getItem failed (${status || "network"}): ${itemId}`);
    await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
  }
}

/**
 * 싼 순서의 후보({ total, raw: { itemId } })를 상품 조회로 확정해 총액이 가장 낮은 매물을 돌려준다. 없으면 null(숨김).
 * accept(후보, 상품) 는 받아도 되면 덧붙일 칸(객체), 아니면 null.
 * shortcut: 조회는 maxLookups 번까지 — 싼 후보가 그보다 많이 연달아 탈락하면 그날은 숨긴다. 숨는 세트가 늘면 올린다.
 */
async function pickLowest(candidates, { getItem, accept = () => ({}), maxLookups = 5 }) {
  let best = null, lookups = 0;
  for (const cand of candidates || []) {
    if (best && cand.total >= best.total) break;   // 남은 후보는 부담금이 없어도 더 비싸다
    if (lookups >= maxLookups) break;
    lookups += 1;
    const item = await getItem(cand.raw.itemId);
    const extra = item && accept(cand, item);
    const cost = extra && landedCost(item);
    if (cost && cost.currency === cand.currency && (!best || cost.total < best.total)) best = { ...cand, ...cost, ...extra };
  }
  return best;
}

module.exports = { US_BUYER, usShipping, usTotal, landedCost, fetchItem, pickLowest };
