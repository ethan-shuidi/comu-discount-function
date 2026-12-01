import { cartLinesDiscountsGenerateRun } from "../src/cart_lines_discounts_generate_run.js";
import * as bundle from "../src/bundle.js";

describe("cartLinesDiscountsGenerateRun", () => {
  it("returns nothing when there are no lines", () => {
    expect(cartLinesDiscountsGenerateRun({ cart: { lines: [] }, discount: { discountClasses: ["PRODUCT"] } })).toEqual({
      operations: [],
    });
  });

  it("returns nothing when the discount is not a product discount", () => {
    const input = buildInput([line({ id: "l1" }), line({ id: "l2" })], { discountClasses: ["ORDER"] });
    expect(cartLinesDiscountsGenerateRun(input)).toEqual({ operations: [] });
  });
});

describe("bundle.buildDiscounts", () => {
  it("applies a 10% two-item tier and splits the discount evenly", () => {
    const input = buildInput([line({ id: "l1" }), line({ id: "l2" })]);
    const result = bundle.buildDiscounts(input);

    expect(result.operations).toHaveLength(1);
    const op = result.operations[0].productDiscountsAdd;
    expect(op.selectionStrategy).toBe("ALL");
    expect(op.candidates).toHaveLength(2);
    expect(op.candidates.map((c) => c.value.fixedAmount.amount)).toEqual(["17.00", "17.00"]);
    expect(op.candidates.map((c) => c.targets[0].cartLine.id)).toEqual(["l1", "l2"]);
  });

  it("uses the highest eligible tier for three items", () => {
    const input = buildInput([
      line({ id: "l1", amount: "100.00" }),
      line({ id: "l2", amount: "100.00" }),
      line({ id: "l3", amount: "100.00" }),
    ]);
    const op = bundle.buildDiscounts(input).operations[0].productDiscountsAdd;

    // 15% of 300.00 = 45.00
    expect(op.candidates.map((c) => c.value.fixedAmount.amount)).toEqual([
      "15.00",
      "15.00",
      "15.00",
    ]);
  });

  it("supports a fixed bundle total", () => {
    const config = baseConfig({
      tiers: [
        { qty: 1 },
        { qty: 2, fixed_total: "300.00" },
      ],
    });
    const input = buildInput([line({ id: "l1", config }), line({ id: "l2", config })]);
    const op = bundle.buildDiscounts(input).operations[0].productDiscountsAdd;

    // 339.98 - 300.00 = 39.98
    expect(op.candidates.map((c) => c.value.fixedAmount.amount)).toEqual(["19.99", "19.99"]);
  });

  it("adds a 100% gift candidate when the threshold is met", () => {
    const input = buildInput([
      line({ id: "l1" }),
      line({ id: "l2" }),
      line({ id: "gift", variantId: 68424271429883, amount: "39.99", gift: true }),
    ]);
    const op = bundle.buildDiscounts(input).operations[0].productDiscountsAdd;

    const gift = op.candidates.find((c) => c.value.percentage);
    expect(gift).toBeDefined();
    expect(gift.targets[0].cartLine.id).toBe("gift");
    expect(gift.targets[0].cartLine.quantity).toBe(1);
    expect(gift.value.percentage.value).toBe(100);
  });

  it("does not discount the gift below the threshold", () => {
    const input = buildInput([
      line({ id: "l1" }),
      line({ id: "gift", variantId: 68424271429883, amount: "39.99", gift: true }),
    ]);
    expect(bundle.buildDiscounts(input).operations).toEqual([]);
  });

  it("ignores a group whose product is not in product_ids", () => {
    const config = baseConfig({ product_ids: [999] });
    const input = buildInput([line({ id: "l1", config }), line({ id: "l2", config })]);
    expect(bundle.buildDiscounts(input).operations).toEqual([]);
  });

  it("ignores lines without a bundle group", () => {
    const input = buildInput([line({ id: "l1", group: "" }), line({ id: "l2", group: "" })]);
    expect(bundle.buildDiscounts(input).operations).toEqual([]);
  });

  it("handles zero-decimal currencies (JPY)", () => {
    const config = baseConfig({
      tiers: [
        { qty: 1 },
        { qty: 2, percent_off: 10 },
      ],
    });
    const input = buildInput(
      [
        line({ id: "l1", amount: "15000", currency: "JPY", config }),
        line({ id: "l2", amount: "15000", currency: "JPY", config }),
      ],
      { currency: "JPY" },
    );
    const op = bundle.buildDiscounts(input).operations[0].productDiscountsAdd;
    expect(op.candidates.map((c) => c.value.fixedAmount.amount)).toEqual(["1500", "1500"]);
  });

  it("splits an odd remainder without losing a minor unit", () => {
    const config = baseConfig({ tiers: [{ qty: 1 }, { qty: 3, percent_off: 10 }] });
    const input = buildInput([
      line({ id: "l1", amount: "1.01", config }),
      line({ id: "l2", amount: "1.01", config }),
      line({ id: "l3", amount: "1.01", config }),
    ]);
    const op = bundle.buildDiscounts(input).operations[0].productDiscountsAdd;
    const amounts = op.candidates.map((c) => c.value.fixedAmount.amount);
    const sum = amounts.reduce((total, amount) => total + Math.round(Number(amount) * 100), 0);

    // subtotal 303, target 272.7 -> 273, discount 30
    expect(sum).toBe(30);
    expect(amounts).toEqual(["0.10", "0.10", "0.10"]);
  });

  it("groups multiple bundle selections independently", () => {
    const input = buildInput([
      line({ id: "a1", group: "a" }),
      line({ id: "a2", group: "a" }),
      line({ id: "b1", group: "b" }),
      line({ id: "b2", group: "b" }),
      line({ id: "b3", group: "b" }),
    ]);
    const op = bundle.buildDiscounts(input).operations[0].productDiscountsAdd;
    expect(op.candidates).toHaveLength(5);
  });
});

describe("currency helpers", () => {
  it("uses the right scale", () => {
    expect(bundle.currencyScale("USD")).toBe(2);
    expect(bundle.currencyScale("JPY")).toBe(0);
    expect(bundle.currencyScale("KWD")).toBe(3);
  });

  it("allocates without losing units", () => {
    expect(bundle.allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(bundle.allocate(0, [1, 2])).toEqual([0, 0]);
  });
});

function baseConfig(overrides = {}) {
  return {
    id: "multipack",
    product_ids: [15441166795003],
    tiers: [
      { qty: 1 },
      { qty: 2, percent_off: 10 },
      { qty: 3, percent_off: 15 },
    ],
    gift: { variant_id: 68424271429883, qty: 1, min_qty: 2 },
    ...overrides,
  };
}

function line({
  id,
  group = "g1",
  offer = "multipack",
  gift = false,
  quantity = 1,
  amount = "169.99",
  currency = "USD",
  variantId = 49075088228603,
  productId = 15441166795003,
  config = baseConfig(),
}) {
  return {
    id,
    quantity,
    cost: { amountPerQuantity: { amount, currencyCode: currency } },
    group: group ? { value: group } : null,
    offer: { value: offer },
    gift: gift ? { value: "1" } : null,
    merchandise: {
      __typename: "ProductVariant",
      id: `gid://shopify/ProductVariant/${variantId}`,
      product: {
        id: `gid://shopify/Product/${productId}`,
        metafield: config ? { jsonValue: config } : null,
      },
    },
  };
}

function buildInput(lines, { discountClasses = ["PRODUCT"], currency = "USD" } = {}) {
  return {
    cart: { lines },
    discount: { discountClasses },
    currency,
  };
}
