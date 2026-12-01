/**
 * Bundle pricing + free gift logic for cart.lines.discounts.generate.run.
 *
 * The theme adds one cart line per unit and tags every line with:
 *   _comu_group  - random id shared by all lines of one bundle selection
 *   _comu_offer  - offer id from the product metafield `comu.bundle_config`
 *   _comu_slot   - 1-based position inside the bundle (informational)
 *   _comu_gift   - "1" on the free gift line
 *
 * This file is deliberately free of Shopify imports so it can be unit tested.
 */

const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG",
  "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
]);

const THREE_DECIMAL_CURRENCIES = new Set([
  "BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND",
]);

export function currencyScale(code) {
  const currency = String(code || "USD").toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(currency)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(currency)) return 3;
  return 2;
}

export function toMinor(amount, scale) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10 ** scale);
}

export function fromMinor(minor, scale) {
  return (minor / 10 ** scale).toFixed(scale);
}

/**
 * Split `total` (minor units) across `weights` (minor units) so the parts add up
 * exactly. Uses the largest remainder method, which keeps every part within one
 * minor unit of its proportional share.
 */
export function allocate(total, weights) {
  const safeTotal = Math.max(0, Math.round(total));
  const count = weights.length;
  if (count === 0) return [];
  if (safeTotal === 0) return weights.map(() => 0);

  const sum = weights.reduce((acc, weight) => acc + Math.max(0, weight), 0);
  const effective = sum > 0 ? weights.map((weight) => Math.max(0, weight)) : weights.map(() => 1);
  const effectiveSum = sum > 0 ? sum : count;

  const raw = effective.map((weight) => (safeTotal * weight) / effectiveSum);
  const parts = raw.map((value) => Math.floor(value));
  let remainder = safeTotal - parts.reduce((acc, value) => acc + value, 0);

  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  let cursor = 0;
  while (remainder > 0) {
    parts[order[cursor % order.length].index] += 1;
    remainder -= 1;
    cursor += 1;
  }

  return parts;
}

export function parseJsonValue(value) {
  if (value == null) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return null;
  }
}

export function pickOffer(config, offerId) {
  if (!config || typeof config !== "object") return null;
  if (Array.isArray(config.offers)) {
    return config.offers.find((offer) => offer && offer.id === offerId) || null;
  }
  if (!offerId || config.id === offerId) return config;
  return null;
}

export function numericId(gid) {
  const match = String(gid || "").match(/\/(\d+)$/);
  return match ? Number(match[1]) : null;
}

function lineAttribute(line, key) {
  const value = line && line[key] && line[key].value;
  return value == null ? "" : String(value);
}

function lineCurrency(line) {
  return line?.cost?.amountPerQuantity?.currencyCode || "USD";
}

function lineUnitMinor(line, scale) {
  return toMinor(line?.cost?.amountPerQuantity?.amount, scale);
}

function lineSubtotalMinor(line, scale) {
  return lineUnitMinor(line, scale) * Math.max(0, Number(line.quantity) || 0);
}

function normalizeTiers(tiers) {
  if (!Array.isArray(tiers)) return [];
  return tiers
    .map((tier) => ({
      qty: Math.max(1, Math.floor(Number(tier?.qty) || 0)),
      percent_off: tier?.percent_off == null ? null : Number(tier.percent_off),
      fixed_total: tier?.fixed_total == null ? null : tier.fixed_total,
    }))
    .filter((tier) => tier.qty > 0)
    .sort((a, b) => a.qty - b.qty);
}

function pickTier(tiers, quantity) {
  let selected = null;
  for (const tier of tiers) {
    if (tier.qty <= quantity) selected = tier;
  }
  return selected;
}

function productIdOf(line) {
  return numericId(line?.merchandise?.product?.id);
}

function variantIdOf(line) {
  return numericId(line?.merchandise?.id);
}

function offerFromLine(line, offerId) {
  const config = parseJsonValue(line?.merchandise?.product?.metafield?.jsonValue);
  return pickOffer(config, offerId);
}

/**
 * @param {object} input Function input (see cart_lines_discounts_generate_run.graphql)
 * @returns {{operations: object[]}}
 */
export function buildDiscounts(input) {
  const lines = input?.cart?.lines || [];
  const discountClasses = (input?.discount?.discountClasses || []).map((value) =>
    String(value).toUpperCase(),
  );

  if (!lines.length || !discountClasses.includes("PRODUCT")) {
    return { operations: [] };
  }

  const groups = new Map();
  for (const line of lines) {
    const groupId = lineAttribute(line, "group");
    if (!groupId) continue;
    if (!groups.has(groupId)) groups.set(groupId, []);
    groups.get(groupId).push(line);
  }

  const candidates = [];

  for (const [groupId, groupLines] of groups) {
    const mains = groupLines.filter((line) => lineAttribute(line, "gift") !== "1");
    const gifts = groupLines.filter((line) => lineAttribute(line, "gift") === "1");
    if (!mains.length) continue;

    const offerId = lineAttribute(mains[0], "offer");
    let offer = null;
    let scale = currencyScale(lineCurrency(mains[0]));

    for (const line of mains) {
      const lineOffer = offerFromLine(line, offerId);
      if (!lineOffer) {
        offer = null;
        break;
      }
      if (!offer) offer = lineOffer;
      if (lineOffer.id !== offer.id) {
        offer = null;
        break;
      }
      const allowed = Array.isArray(offer.product_ids) ? offer.product_ids.map(Number) : [];
      if (allowed.length && !allowed.includes(productIdOf(line))) {
        offer = null;
        break;
      }
    }

    if (!offer) continue;

    const quantity = mains.reduce((total, line) => total + (Number(line.quantity) || 0), 0);
    const subtotal = mains.reduce((total, line) => total + lineSubtotalMinor(line, scale), 0);
    if (subtotal <= 0) continue;

    const tiers = normalizeTiers(offer.tiers);
    const tier = pickTier(tiers, quantity);

    if (tier) {
      let target = subtotal;
      if (Number.isFinite(tier.percent_off) && tier.percent_off > 0) {
        const percent = Math.min(100, tier.percent_off);
        target = Math.round((subtotal * (100 - percent)) / 100);
      } else if (tier.fixed_total != null) {
        target = toMinor(tier.fixed_total, scale);
      }

      const discount = Math.max(0, subtotal - target);
      if (discount > 0) {
        const weights = mains.map((line) => lineSubtotalMinor(line, scale));
        const parts = allocate(discount, weights);
        const message = offer.title
          ? String(offer.title)
          : `${tier.qty} items bundle`;

        mains.forEach((line, index) => {
          if (parts[index] <= 0) return;
          candidates.push({
            message,
            targets: [{ cartLine: { id: line.id } }],
            value: {
              fixedAmount: {
                amount: fromMinor(parts[index], scale),
                appliesToEachItem: false,
              },
            },
          });
        });
      }
    }

    const gift = offer.gift;
    if (gift && gift.variant_id != null && Number(gift.min_qty || 0) <= quantity) {
      const giftVariantId = Number(gift.variant_id);
      const maxGiftQty = Math.max(1, Math.floor(Number(gift.qty) || 1));
      let remaining = maxGiftQty;

      for (const line of gifts) {
        if (remaining <= 0) break;
        if (variantIdOf(line) !== giftVariantId) continue;
        const take = Math.min(Number(line.quantity) || 0, remaining);
        if (take <= 0) continue;
        remaining -= take;
        candidates.push({
          message: offer.gift_label ? String(offer.gift_label) : "Free gift",
          targets: [{ cartLine: { id: line.id, quantity: take } }],
          value: { percentage: { value: 100 } },
        });
      }
    }
  }

  if (!candidates.length) return { operations: [] };

  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates,
          selectionStrategy: "ALL",
        },
      },
    ],
  };
}
