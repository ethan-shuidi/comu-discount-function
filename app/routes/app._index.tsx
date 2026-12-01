import type { CSSProperties } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  defaultOffer,
  numericIdFromGid,
  validateOffer,
  type BundleOffer,
} from "../bundle-config";

type ProductSummary = { id: string; title: string; handle: string };

type DiscountState = "active" | "missing" | "inactive" | "unknown";

type LoaderData = {
  products: ProductSummary[];
  selectedProduct: ProductSummary | null;
  configText: string;
  configError: string | null;
  discount: { state: DiscountState; title?: string; detail?: string };
};

type ActionData = { ok: boolean; message: string } | null;

const DISCOUNT_TITLE = "Bundle discount";

export const loader = async ({ request }: LoaderFunctionArgs): Promise<LoaderData> => {
  const { admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  const requestedProductId = url.searchParams.get("productId");

  const products = await loadProducts(admin);
  const selectedProduct =
    products.find((product) => product.id === requestedProductId) ||
    products[0] ||
    null;

  let configText = "";
  let configError: string | null = null;
  let discount: LoaderData["discount"] = { state: "unknown" };

  if (selectedProduct) {
    const product = await loadProduct(admin, selectedProduct.id);
    const productNumericId = numericIdFromGid(selectedProduct.id) || 0;

    if (product?.metafield?.value) {
      try {
        configText = JSON.stringify(JSON.parse(product.metafield.value), null, 2);
      } catch {
        configText = product.metafield.value;
        configError = "Saved metafield is not valid JSON. Fix it and save again.";
      }
    } else {
      configText = JSON.stringify(defaultOffer(productNumericId), null, 2);
    }
  }

  discount = await loadDiscountState(admin);

  return {
    products,
    selectedProduct,
    configText,
    configError,
    discount,
  };
};

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionData> => {
  const { admin } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") || "");

  if (intent === "save") {
    const productId = String(formData.get("productId") || "");
    const configRaw = String(formData.get("config") || "");
    const productNumericId = numericIdFromGid(productId);

    if (!productId || !productNumericId) {
      return { ok: false, message: "Select a product first." };
    }

    const validation = validateOffer(configRaw, productNumericId);
    if (!validation.ok) {
      return { ok: false, message: validation.error };
    }

    await ensureDefinition(admin);

    const response = await admin.graphql(
      `#graphql
        mutation SaveBundleConfig($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            metafields { id key namespace }
            userErrors { field message code }
          }
        }`,
      {
        variables: {
          metafields: [
            {
              ownerId: productId,
              namespace: "comu",
              key: "bundle_config",
              type: "json",
              value: JSON.stringify(validation.offer),
            },
          ],
        },
      },
    );
    const json = await response.json();
    const errors = json.data?.metafieldsSet?.userErrors || [];
    if (errors.length) {
      return { ok: false, message: errors.map((error: any) => error.message).join("; ") };
    }

    return { ok: true, message: "Bundle config saved." };
  }

  if (intent === "create-discount") {
    const state = await loadDiscountState(admin);
    if (state.state === "active") {
      return { ok: true, message: "Automatic discount is already active." };
    }

    const response = await admin.graphql(
      `#graphql
        mutation CreateBundleDiscount($automaticAppDiscount: DiscountAutomaticAppInput!) {
          discountAutomaticAppCreate(automaticAppDiscount: $automaticAppDiscount) {
            automaticAppDiscount { discountId title status }
            userErrors { field message }
          }
        }`,
      {
        variables: {
          automaticAppDiscount: {
            title: DISCOUNT_TITLE,
            functionHandle: "bundle-discount",
            startsAt: new Date().toISOString(),
            discountClasses: ["PRODUCT"],
            combinesWith: {
              orderDiscounts: true,
              productDiscounts: true,
              shippingDiscounts: true,
            },
          },
        },
      },
    );
    const json = await response.json();
    const errors = json.data?.discountAutomaticAppCreate?.userErrors || [];
    if (errors.length) {
      return {
        ok: false,
        message: `${errors.map((error: any) => error.message).join("; ")} — deploy the bundle-discount function first.`,
      };
    }

    return { ok: true, message: "Automatic discount created." };
  }

  return { ok: false, message: "Unknown action." };
};

export default function BundleConfigPage() {
  const { products, selectedProduct, configText, configError, discount } =
    useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";


  if (!selectedProduct) {
    return (
      <s-page heading="Bundle offers">
        <s-section heading="No products found">
          <s-paragraph>
            Add a product to this store, then install the app again to grant the
            required scopes.
          </s-paragraph>
        </s-section>
      </s-page>
    );
  }

  return (
    <s-page heading="Bundle offers">
      <s-section heading="Product">
        <Form method="get">
          <label style={labelStyle} htmlFor="productId">
            Choose the product this offer applies to
          </label>
          <select
            id="productId"
            name="productId"
            defaultValue={selectedProduct.id}
            style={inputStyle}
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
          >
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.title}
              </option>
            ))}
          </select>
          <noscript>
            <button type="submit" style={buttonStyle}>
              Load
            </button>
          </noscript>
        </Form>
      </s-section>

      {actionData ? (
        <div
          style={{
            ...bannerStyle,
            background: actionData.ok ? "#e4f5e9" : "#fde8e8",
            color: actionData.ok ? "#0a5c2b" : "#8a1c1c",
          }}
        >
          {actionData.message}
        </div>
      ) : null}

      {configError ? (
        <div style={{ ...bannerStyle, background: "#fff4d6", color: "#6b4e00" }}>
          {configError}
        </div>
      ) : null}

      <s-section heading="Offer config">
        <p style={hintStyle}>
          Stored on the product metafield <code>comu.bundle_config</code>. The
          storefront and the discount function read the same value.
        </p>
        <Form method="post" key={selectedProduct.id}>
          <input type="hidden" name="intent" value="save" />
          <input type="hidden" name="productId" value={selectedProduct.id} />
          <label style={labelStyle} htmlFor="config">
            JSON
          </label>
          <textarea
            id="config"
            name="config"
            defaultValue={configText}
            rows={22}
            spellCheck={false}
            style={{ ...inputStyle, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}
          />
          <p style={hintStyle}>
            <code>tiers[].percent_off</code> or <code>tiers[].fixed_total</code> —
            use one per tier. <code>gift.variant_id</code> is the numeric variant
            id (the same number the storefront sends to <code>cart/add.js</code>).
          </p>
          <button type="submit" style={buttonStyle} disabled={busy}>
            {busy ? "Saving…" : "Save config"}
          </button>
        </Form>
      </s-section>

      <s-section heading="Automatic discount">
        <p style={hintStyle}>
          One automatic product discount is shared by every product that has a
          config. It only discounts cart lines tagged by the bundle UI.
        </p>
        <p style={{ margin: "8px 0 16px" }}>
          Status: <strong>{discountLabel(discount.state)}</strong>
          {discount.detail ? <span> — {discount.detail}</span> : null}
        </p>
        <Form method="post">
          <input type="hidden" name="intent" value="create-discount" />
          <button type="submit" style={buttonStyle} disabled={busy}>
            {discount.state === "active" ? "Re-check status" : "Create automatic discount"}
          </button>
        </Form>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};

async function loadProducts(admin: any): Promise<ProductSummary[]> {
  const response = await admin.graphql(
    `#graphql
      query BundleProducts {
        products(first: 100, sortKey: TITLE) {
          nodes { id title handle }
        }
      }`,
  );
  const json = await response.json();
  return json.data?.products?.nodes || [];
}

async function loadProduct(admin: any, id: string) {
  const response = await admin.graphql(
    `#graphql
      query BundleProduct($id: ID!) {
        product(id: $id) {
          id
          metafield(namespace: "comu", key: "bundle_config") { value }
        }
      }`,
    { variables: { id } },
  );
  const json = await response.json();
  return json.data?.product || null;
}

async function loadDiscountState(admin: any): Promise<LoaderData["discount"]> {
  const response = await admin.graphql(
    `#graphql
      query BundleDiscounts {
        discountNodes(first: 50, query: "method:automatic") {
          nodes {
            id
            discount {
              ... on DiscountAutomaticApp {
                title
                status
                appDiscountType { functionId }
              }
            }
          }
        }
      }`,
  );
  const json = await response.json();
  const nodes = json.data?.discountNodes?.nodes || [];
  const match = nodes.find((node: any) => node.discount?.title === DISCOUNT_TITLE);

  if (!match) return { state: "missing" };

  const status = String(match.discount.status || "").toUpperCase();
  if (status === "ACTIVE") {
    return { state: "active", title: match.discount.title };
  }
  return { state: "inactive", title: match.discount.title, detail: status };
}

async function ensureDefinition(admin: any) {
  const response = await admin.graphql(
    `#graphql
      mutation EnsureBundleDefinition {
        metafieldDefinitionCreate(definition: {
          name: "Bundle config"
          namespace: "comu"
          key: "bundle_config"
          type: "json"
          ownerType: PRODUCT
        }) {
          createdDefinition { id }
          userErrors { message code }
        }
      }`,
  );
  const json = await response.json();
  const errors = json.data?.metafieldDefinitionCreate?.userErrors || [];
  const blocking = errors.filter((error: any) => {
    const message = String(error.message || "").toLowerCase();
    return !message.includes("already") && error.code !== "TAKEN";
  });
  return blocking;
}

function discountLabel(state: DiscountState) {
  switch (state) {
    case "active":
      return "Active";
    case "inactive":
      return "Exists but not active";
    case "missing":
      return "Not created";
    default:
      return "Unknown";
  }
}

const labelStyle: CSSProperties = {
  display: "block",
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 6,
};

const hintStyle: CSSProperties = {
  fontSize: 13,
  color: "#616161",
  margin: "6px 0 12px",
};

const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "8px 10px",
  border: "1px solid #c9cccf",
  borderRadius: 8,
  fontSize: 14,
  background: "#fff",
};

const buttonStyle: CSSProperties = {
  marginTop: 12,
  padding: "9px 18px",
  border: "none",
  borderRadius: 8,
  background: "#1a1a1a",
  color: "#fff",
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
};

const bannerStyle: CSSProperties = {
  margin: "12px 20px",
  padding: "10px 14px",
  borderRadius: 8,
  fontSize: 14,
};
