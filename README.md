# comu-discount-function

Shopify app for Comu bundles: tier pricing + free gift, applied at checkout by a
Shopify Function. The storefront UI lives in the `comu-theme` repository; this
app owns the pricing authority and the merchant config page.

## What it does

- Admin page (`/app`) picks a product and edits `comu.bundle_config` (JSON
  metafield on the product).
- `bundle-discount` Function reads the same metafield from each cart line,
  groups lines by `_comu_group`, validates the composition, and applies:
  - a tier discount (`percent_off` or `fixed_total`), split across the main lines;
  - a 100% discount on the gift line when the threshold is met.
- The admin page also creates the one automatic product discount that runs the
  Function (`functionHandle = bundle-discount`).

## Cart line contract

The theme adds one line per unit with these line item properties:

| Property | Meaning |
|---|---|
| `_comu_group` | Random id shared by all lines of one bundle selection |
| `_comu_offer` | `id` from the product config |
| `_comu_slot` | 1-based position inside the bundle |
| `_comu_gift` | `"1"` on the free gift line |

Lines without `_comu_group` are never discounted.

## Config shape

```json
{
  "id": "multipack",
  "product_ids": [15441166795003],
  "tiers": [
    { "qty": 1 },
    { "qty": 2, "percent_off": 10 },
    { "qty": 3, "percent_off": 15 }
  ],
  "gift": { "variant_id": 68424271429883, "qty": 1, "min_qty": 2 }
}
```

- `tiers[].qty` — total main units required for that tier.
- `tiers[].percent_off` **or** `tiers[].fixed_total` — use one. `fixed_total` is
  in the store currency (e.g. `"300.00"`).
- `gift.variant_id` — numeric variant id, the same value the theme sends to
  `cart/add.js`.
- `product_ids` — numeric product ids allowed in the bundle; the admin page adds
  the current product automatically.

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Link this directory to a Shopify app (creates the client id and app URLs):

   ```bash
   npm run config:link
   ```

   The app needs `write_products,write_discounts` scopes (already in
   `shopify.app.toml`). Reinstall the app on the store after changing scopes.

3. Deploy the extension:

   ```bash
   npm run deploy
   ```

4. Make sure the theme bundle block is installed on the product template in
   `comu-theme` and the product has a `comu.bundle_config` metafield (the admin
   page writes it).

5. Open the app in Shopify admin, pick the product, edit the JSON, click
   **Save config**, then **Create automatic discount**.

6. Test a real checkout: add the bundle from the product page and confirm the
   order lines and totals.

## Development

```bash
npm run dev        # Shopify CLI dev tunnel + embedded app
npm run typecheck
npm run lint
npm test --workspace=bundle-discount
```

The Function logic is in
`extensions/bundle-discount/src/bundle.js` and is covered by
`extensions/bundle-discount/tests/bundle.test.js`. The test suite uses USD, JPY
and a fixed-total tier so currency scale and rounding stay covered.

Run the built WASM against the sample cart (two main lines + one gift):

```bash
shopify app function build --path extensions/bundle-discount
shopify app function run \
  --path extensions/bundle-discount \
  --input "$(pwd)/extensions/bundle-discount/tests/fixtures/two-pack-with-gift.json"
```

Expected output: two fixed-amount candidates of `17.00` and one 100% candidate
on the gift line.

## Notes / limits

- The automatic discount applies store-wide, but only lines carrying
  `_comu_group` are discounted, so manually added products are untouched.
- One automatic discount (`Bundle discount`) serves every configured product.
- Gift quantity is capped by `gift.qty`; extra gift units are charged normally.
- Fixed totals are expressed in store currency. On multi-currency markets,
  verify the display/checkout rounding before enabling a fixed-total tier.
- Cart Transform (merging bundle lines into one line) is intentionally out of
  scope for this first version.
