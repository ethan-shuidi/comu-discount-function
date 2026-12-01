export type BundleTier = {
  qty: number;
  percent_off?: number;
  fixed_total?: string;
};

export type BundleGift = {
  variant_id: number;
  qty: number;
  min_qty: number;
};

export type BundleOffer = {
  id: string;
  title?: string;
  badge?: string;
  gift_label?: string;
  product_ids: number[];
  tiers: BundleTier[];
  gift?: BundleGift;
};

export type ValidationResult =
  | { ok: true; offer: BundleOffer }
  | { ok: false; error: string };

export function numericIdFromGid(gid: string | null | undefined): number | null {
  if (!gid) return null;
  const match = String(gid).match(/\/(\d+)$/);
  return match ? Number(match[1]) : null;
}

function asPositiveInt(value: unknown): number | null {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  if (!Number.isInteger(number)) return null;
  return number;
}

export function validateOffer(raw: unknown, productId: number): ValidationResult {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return { ok: false, error: "Config is not valid JSON." };
    }
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "Config must be a JSON object." };
  }

  const input = value as Record<string, unknown>;
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (!id) return { ok: false, error: "`id` is required (for example \"multipack\")." };

  const rawTiers = Array.isArray(input.tiers) ? input.tiers : [];
  if (!rawTiers.length) return { ok: false, error: "`tiers` must contain at least one tier." };

  const tiers: BundleTier[] = [];
  const seenQuantities = new Set<number>();

  for (const [index, rawTier] of rawTiers.entries()) {
    if (!rawTier || typeof rawTier !== "object") {
      return { ok: false, error: `tiers[${index}] must be an object.` };
    }
    const tier = rawTier as Record<string, unknown>;
    const qty = asPositiveInt(tier.qty);
    if (qty == null) {
      return { ok: false, error: `tiers[${index}].qty must be a positive integer.` };
    }
    if (seenQuantities.has(qty)) {
      return { ok: false, error: `tiers contains qty ${qty} more than once.` };
    }
    seenQuantities.add(qty);

    const hasPercent = tier.percent_off != null;
    const hasFixed = tier.fixed_total != null;
    if (hasPercent && hasFixed) {
      return { ok: false, error: `tiers[${index}] can only use one of percent_off / fixed_total.` };
    }

    if (hasPercent) {
      const percent = Number(tier.percent_off);
      if (!Number.isFinite(percent) || percent <= 0 || percent >= 100) {
        return { ok: false, error: `tiers[${index}].percent_off must be between 0 and 100.` };
      }
      tiers.push({ qty, percent_off: percent });
    } else if (hasFixed) {
      const fixed = Number(tier.fixed_total);
      if (!Number.isFinite(fixed) || fixed <= 0) {
        return { ok: false, error: `tiers[${index}].fixed_total must be a positive number.` };
      }
      tiers.push({ qty, fixed_total: Number(fixed).toFixed(2) });
    } else {
      tiers.push({ qty });
    }
  }

  tiers.sort((a, b) => a.qty - b.qty);

  const rawProductIds = Array.isArray(input.product_ids) ? input.product_ids : [];
  const productIds = rawProductIds
    .map((value) => asPositiveInt(value))
    .filter((value): value is number => value != null);
  if (!productIds.includes(productId)) productIds.push(productId);

  let gift: BundleGift | undefined;
  if (input.gift != null) {
    if (typeof input.gift !== "object" || Array.isArray(input.gift)) {
      return { ok: false, error: "`gift` must be an object or omitted." };
    }
    const rawGift = input.gift as Record<string, unknown>;
    const variantId = asPositiveInt(rawGift.variant_id);
    const giftQty = asPositiveInt(rawGift.qty) ?? 1;
    const minQty = asPositiveInt(rawGift.min_qty) ?? 1;
    if (variantId == null) {
      return { ok: false, error: "gift.variant_id must be a numeric variant id." };
    }
    gift = { variant_id: variantId, qty: giftQty, min_qty: minQty };
  }

  const offer: BundleOffer = {
    id,
    product_ids: Array.from(new Set(productIds)),
    tiers,
    ...(typeof input.title === "string" && input.title.trim() ? { title: input.title.trim() } : {}),
    ...(typeof input.badge === "string" && input.badge.trim() ? { badge: input.badge.trim() } : {}),
    ...(typeof input.gift_label === "string" && input.gift_label.trim()
      ? { gift_label: input.gift_label.trim() }
      : {}),
    ...(gift ? { gift } : {}),
  };

  return { ok: true, offer };
}

export function defaultOffer(productId: number): BundleOffer {
  return {
    id: "multipack",
    product_ids: [productId],
    tiers: [
      { qty: 1 },
      { qty: 2, percent_off: 10 },
      { qty: 3, percent_off: 15 },
    ],
  };
}
