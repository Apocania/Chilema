import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChefHat,
  CircleAlert,
  ClipboardList,
  LoaderCircle,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Settings,
  Store as StoreIcon,
  Truck,
} from "lucide-react";
import { api, ApiError, money, timestamp } from "./api";
import { FoodArt } from "./FoodArt";
import SpecificationEditor from "./SpecificationEditor";
import type {
  MerchantAuditLog,
  MerchantCatalog,
  MerchantProduct,
  MerchantSku,
  MerchantStore,
  Order,
  User,
} from "./types";
import { deliveryLabel } from "./delivery";
import "./merchant.css";

type TabId = "orders" | "catalog" | "settings";
type OrderFilter = "ALL" | "PENDING_ACCEPT" | "ACTIVE" | "COMPLETED";

const IMAGE_OPTIONS = [
  { value: "rice", label: "米饭" },
  { value: "tomato", label: "家常菜" },
  { value: "beef", label: "牛肉" },
  { value: "soup", label: "汤品" },
  { value: "salad", label: "轻食沙拉" },
  { value: "sandwich", label: "三明治/烘焙" },
  { value: "noodle", label: "面食" },
  { value: "tea", label: "茶饮" },
  { value: "lime", label: "果茶" },
] as const;

const COMMON_INGREDIENTS = [
  "鸡肉",
  "牛肉",
  "大米",
  "小麦",
  "鸡蛋",
  "大豆",
  "乳制品",
  "辣椒",
  "坚果",
  "葱",
  "蔬菜",
] as const;

function parseIngredientsText(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[,，、]/)) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function toggleIngredientText(raw: string, term: string): string {
  const list = parseIngredientsText(raw);
  const next = list.includes(term)
    ? list.filter((item) => item !== term)
    : [...list, term];
  return next.join("、");
}

const ORDER_STATE_LABEL: Record<string, string> = {
  PENDING: "待买家付款",
  NOT_STARTED: "待接单",
  ACCEPTED: "已接单",
  PREPARING: "备餐中",
  DELIVERING: "配送中（模拟骑手）",
  COMPLETED: "已送达",
  CLOSED: "超时/已关闭",
  REFUNDED: "买家已取消退款",
};

function fenToYuanInput(fen: number): string {
  return (fen / 100).toFixed(fen % 100 === 0 ? 0 : 2);
}

function parseYuanToFen(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const value = Math.round(Number(trimmed) * 100);
  return Number.isSafeInteger(value) ? value : null;
}

function SkuRow({
  storeId,
  sku,
  busy,
  onMutate,
}: {
  storeId: number;
  sku: MerchantSku;
  busy: boolean;
  onMutate: (fn: () => Promise<void>, successMessage: string) => void;
}) {
  const [name, setName] = useState(sku.name);
  const [priceYuan, setPriceYuan] = useState(fenToYuanInput(sku.price));
  const [onHand, setOnHand] = useState(String(sku.onHand));

  useEffect(() => {
    setName(sku.name);
    setPriceYuan(fenToYuanInput(sku.price));
    setOnHand(String(sku.onHand));
  }, [sku.id, sku.name, sku.price, sku.onHand]);

  const priceFen = parseYuanToFen(priceYuan);
  const parsedOnHand = /^\d+$/.test(onHand.trim()) ? Number(onHand.trim()) : -1;
  const skuDirty = name.trim() !== sku.name || priceFen !== sku.price;
  const invDirty = parsedOnHand !== sku.onHand;

  return (
    <tr>
      <th scope="row">
        <input
          className="merchant-inline-name"
          aria-label={`规格名称 ${sku.id}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={64}
          readOnly={Object.keys(sku.specValues ?? {}).length > 0}
        />
        {sku.enabled === false && <small className="muted">已停售</small>}
      </th>
      <td className="merchant-num">
        <input
          className="merchant-inline-input"
          aria-label={`规格单价 ${sku.name}（元）`}
          inputMode="decimal"
          value={priceYuan}
          onChange={(e) => setPriceYuan(e.target.value)}
        />
      </td>
      <td className="merchant-num">
        <input
          className="merchant-inline-input"
          aria-label={`总库存 ${sku.name}`}
          inputMode="numeric"
          value={onHand}
          onChange={(e) => setOnHand(e.target.value)}
        />
      </td>
      <td className="merchant-num">{sku.reserved}</td>
      <td className="merchant-num">
        <strong>{sku.available}</strong>
      </td>
      <td>
        <div className="merchant-row-actions">
          <button
            type="button"
            className={`merchant-small-btn ${skuDirty ? "primary" : ""}`}
            disabled={
              busy || !skuDirty || !name.trim() || !priceFen || priceFen < 1
            }
            onClick={() => {
              if (!priceFen || priceFen < 1) return;
              onMutate(async () => {
                await api(`/merchant/stores/${storeId}/skus/${sku.id}`, {
                  method: "PATCH",
                  body: JSON.stringify({ name: name.trim(), price: priceFen }),
                });
              }, `已更新规格「${name.trim()}」`);
            }}
          >
            保存价格
          </button>
          <button
            type="button"
            className={`merchant-small-btn ${invDirty ? "primary" : ""}`}
            disabled={busy || !invDirty || parsedOnHand < 0}
            onClick={() => {
              onMutate(async () => {
                await api(
                  `/merchant/stores/${storeId}/skus/${sku.id}/inventory`,
                  {
                    method: "PATCH",
                    body: JSON.stringify({ onHand: parsedOnHand }),
                  },
                );
              }, `已调整「${sku.name}」总库存为 ${parsedOnHand}`);
            }}
          >
            更新库存
          </button>
        </div>
      </td>
    </tr>
  );
}

function ProductBlock({
  storeId,
  product,
  busy,
  onMutate,
}: {
  storeId: number;
  product: MerchantProduct;
  busy: boolean;
  onMutate: (fn: () => Promise<void>, successMessage: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const [addingSku, setAddingSku] = useState(false);
  const [name, setName] = useState(product.name);
  const [category, setCategory] = useState(product.category);
  const [description, setDescription] = useState(product.description);
  const [tags, setTags] = useState(product.tags.join(","));
  const [image, setImage] = useState(product.image);
  const [ingredientsText, setIngredientsText] = useState(
    (product.ingredients ?? []).join("、"),
  );
  const [skuName, setSkuName] = useState("");
  const [skuPriceYuan, setSkuPriceYuan] = useState("20");
  const [skuOnHand, setSkuOnHand] = useState("30");

  useEffect(() => {
    setName(product.name);
    setCategory(product.category);
    setDescription(product.description);
    setTags(product.tags.join(","));
    setImage(product.image);
    setIngredientsText((product.ingredients ?? []).join("、"));
  }, [product]);

  const parsedIngredients = parseIngredientsText(ingredientsText);

  return (
    <section className="merchant-product-block">
      <div
        className={`merchant-product-head ${product.active ? "" : "inactive"}`}
      >
        <div className="merchant-product-title">
          <div className="merchant-dish-thumb">
            <FoodArt kind={product.image} />
          </div>
          <div>
            <h3>
              {product.name}{" "}
              <span
                className={`merchant-badge ${product.active ? "open" : "closed"}`}
              >
                {product.active ? "已上架" : "已下架"}
              </span>
            </h3>
            <p>
              {product.category}
              {product.tags.length > 0
                ? ` · ${product.tags.join(" / ")}`
                : ""}{" "}
              · {product.description}
            </p>
            <div className="merchant-dietary-meta">
              <span
                className={`merchant-dietary-pill ${product.ingredientsKnown ? "" : "unknown"}`}
              >
                {product.ingredientsKnown && product.ingredients.length > 0
                  ? `配料：${product.ingredients.join("、")}`
                  : "配料未声明"}
              </span>
            </div>
          </div>
        </div>
        <div className="merchant-row-actions">
          <button
            type="button"
            className="merchant-small-btn"
            disabled={busy}
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? "收起编辑" : "编辑菜品"}
          </button>
          {!product.specGroups?.length && (
            <button
              type="button"
              className="merchant-small-btn"
              disabled={busy}
              onClick={() => setAddingSku((v) => !v)}
            >
              {addingSku ? "取消规格" : "+ 新增规格"}
            </button>
          )}
          <button
            type="button"
            className="merchant-small-btn"
            disabled={busy}
            onClick={() => setConfiguring((v) => !v)}
          >
            {configuring ? "收起规格配置" : "配置规格"}
          </button>
          <button
            type="button"
            className="merchant-small-btn"
            disabled={busy}
            onClick={() =>
              onMutate(
                async () => {
                  await api(
                    `/merchant/stores/${storeId}/products/${product.id}`,
                    {
                      method: "PATCH",
                      body: JSON.stringify({
                        name: product.name,
                        description: product.description,
                        category: product.category,
                        tags: product.tags.join(","),
                        image: product.image,
                        active: !product.active,
                        ingredientsKnown: product.ingredientsKnown,
                        ingredients: product.ingredients,
                      }),
                    },
                  );
                },
                `菜品「${product.name}」已${product.active ? "下架" : "上架"}`,
              )
            }
          >
            {product.active ? "下架" : "重新上架"}
          </button>
        </div>
      </div>

      {editing && (
        <form
          className="merchant-form-panel"
          style={{
            border: 0,
            borderBottom: "1px solid #ebf0e7",
            borderRadius: 0,
          }}
          onSubmit={(e) => {
            e.preventDefault();
            onMutate(async () => {
              const items = parseIngredientsText(ingredientsText);
              await api(`/merchant/stores/${storeId}/products/${product.id}`, {
                method: "PATCH",
                body: JSON.stringify({
                  name: name.trim(),
                  description: description.trim(),
                  category: category.trim(),
                  tags: tags.trim(),
                  image,
                  active: product.active,
                  ingredientsKnown: items.length > 0,
                  ingredients: items,
                }),
              });
              setEditing(false);
            }, `已更新菜品「${name.trim()}」`);
          }}
        >
          <div className="merchant-form-grid">
            <div className="merchant-field">
              <label htmlFor={`prod-name-${product.id}`}>菜品名称</label>
              <input
                id={`prod-name-${product.id}`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={100}
              />
            </div>
            <div className="merchant-field">
              <label htmlFor={`prod-cat-${product.id}`}>菜品分类</label>
              <input
                id={`prod-cat-${product.id}`}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                required
                maxLength={32}
              />
            </div>
            <div className="merchant-field">
              <label htmlFor={`prod-tags-${product.id}`}>
                标签（逗号分隔）
              </label>
              <input
                id={`prod-tags-${product.id}`}
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                maxLength={200}
              />
            </div>
            <div className="merchant-field">
              <label htmlFor={`prod-img-${product.id}`}>图示</label>
              <select
                id={`prod-img-${product.id}`}
                value={image}
                onChange={(e) => setImage(e.target.value)}
              >
                {IMAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="merchant-field full">
              <label htmlFor={`prod-ing-${product.id}`}>
                声明配料（顿号或逗号分隔，留空视为未声明）
              </label>
              <input
                id={`prod-ing-${product.id}`}
                value={ingredientsText}
                onChange={(e) => setIngredientsText(e.target.value)}
                placeholder="例如：鸡肉、大米、大豆、蔬菜"
                maxLength={300}
              />
              <div
                className="merchant-ingredient-chips"
                role="group"
                aria-label="常用配料快捷选择"
              >
                {COMMON_INGREDIENTS.map((term) => (
                  <button
                    key={term}
                    type="button"
                    className="merchant-ing-chip"
                    aria-pressed={parsedIngredients.includes(term)}
                    onClick={() =>
                      setIngredientsText((prev) =>
                        toggleIngredientText(prev, term),
                      )
                    }
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
            <div className="merchant-field full">
              <label htmlFor={`prod-desc-${product.id}`}>菜品介绍</label>
              <input
                id={`prod-desc-${product.id}`}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
                maxLength={300}
              />
            </div>
          </div>
          <div className="merchant-form-actions">
            <button
              type="button"
              className="merchant-btn-secondary"
              onClick={() => setEditing(false)}
            >
              取消
            </button>
            <button
              type="submit"
              className="merchant-btn-primary"
              disabled={busy}
            >
              保存菜品信息
            </button>
          </div>
        </form>
      )}

      {configuring && (
        <SpecificationEditor
          key={`${product.id}:${product.specVersion ?? 0}`}
          product={product}
          storeId={storeId}
          onClose={() => setConfiguring(false)}
          onSaved={async () => {
            await onMutate(async () => {}, "规格配置已保存，菜单已更新");
          }}
        />
      )}

      {addingSku && !product.specGroups?.length && (
        <form
          className="merchant-form-panel"
          style={{
            border: 0,
            borderBottom: "1px solid #ebf0e7",
            borderRadius: 0,
          }}
          onSubmit={(e) => {
            e.preventDefault();
            const priceFen = parseYuanToFen(skuPriceYuan);
            const onHandNum = /^\d+$/.test(skuOnHand.trim())
              ? Number(skuOnHand.trim())
              : -1;
            if (!priceFen || priceFen < 1 || onHandNum < 0) return;
            onMutate(async () => {
              await api(
                `/merchant/stores/${storeId}/products/${product.id}/skus`,
                {
                  method: "POST",
                  body: JSON.stringify({
                    name: skuName.trim(),
                    price: priceFen,
                    onHand: onHandNum,
                  }),
                },
              );
              setSkuName("");
              setAddingSku(false);
            }, `已新增规格「${skuName.trim()}」`);
          }}
        >
          <div className="merchant-form-grid">
            <div className="merchant-field">
              <label htmlFor={`new-sku-name-${product.id}`}>新规格名称</label>
              <input
                id={`new-sku-name-${product.id}`}
                placeholder="如：大份 / 少冰"
                value={skuName}
                onChange={(e) => setSkuName(e.target.value)}
                required
                maxLength={64}
              />
            </div>
            <div className="merchant-field">
              <label htmlFor={`new-sku-price-${product.id}`}>售价（元）</label>
              <input
                id={`new-sku-price-${product.id}`}
                inputMode="decimal"
                value={skuPriceYuan}
                onChange={(e) => setSkuPriceYuan(e.target.value)}
                required
              />
            </div>
            <div className="merchant-field">
              <label htmlFor={`new-sku-stock-${product.id}`}>初始总库存</label>
              <input
                id={`new-sku-stock-${product.id}`}
                inputMode="numeric"
                value={skuOnHand}
                onChange={(e) => setSkuOnHand(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="merchant-form-actions">
            <button
              type="button"
              className="merchant-btn-secondary"
              onClick={() => setAddingSku(false)}
            >
              取消
            </button>
            <button
              type="submit"
              className="merchant-btn-primary"
              disabled={busy}
            >
              确认新增规格
            </button>
          </div>
        </form>
      )}

      <div
        className="merchant-table-wrap"
        style={{ border: 0, borderRadius: 0 }}
        tabIndex={0}
        role="region"
        aria-label={`${product.name} 规格与库存`}
      >
        <table className="merchant-table">
          <thead>
            <tr>
              <th scope="col">规格名称</th>
              <th scope="col">单价（元）</th>
              <th scope="col">总库存</th>
              <th scope="col">已预占</th>
              <th scope="col">当前可售</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            {product.skus.map((sku) => (
              <SkuRow
                key={sku.id}
                storeId={storeId}
                sku={sku}
                busy={busy}
                onMutate={onMutate}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function MerchantPanel({
  user,
  onStoreChanged,
  onNotice,
}: {
  user: User;
  onStoreChanged: () => Promise<void>;
  onNotice: (message: string) => void;
}) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<TabId>("orders");
  const [selectedStoreId, setSelectedStoreId] = useState<number>(
    user.merchantStoreIds?.[0] ?? 0,
  );
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("ALL");
  const [showNewProduct, setShowNewProduct] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // New product form fields
  const [npName, setNpName] = useState("");
  const [npCategory, setNpCategory] = useState("招牌菜");
  const [npDesc, setNpDesc] = useState("");
  const [npTags, setNpTags] = useState("");
  const [npImage, setNpImage] = useState("rice");
  const [npIngredients, setNpIngredients] = useState("");
  const [npSkuName, setNpSkuName] = useState("标准份");
  const [npPriceYuan, setNpPriceYuan] = useState("22");
  const [npOnHand, setNpOnHand] = useState("30");

  const [deliveryMode, setDeliveryMode] = useState<"SIMULATED" | "RIDER">(
    "SIMULATED",
  );
  const [pickupPoint, setPickupPoint] = useState("");

  // Store settings form fields
  const [stName, setStName] = useState("");
  const [stCategory, setStCategory] = useState("");
  const [stDesc, setStDesc] = useState("");
  const [stOpen, setStOpen] = useState(true);
  const [stMode, setStMode] = useState<"SIMULATED" | "MERCHANT">("SIMULATED");
  const [stDeliveryYuan, setStDeliveryYuan] = useState("0");
  const [stPackagingYuan, setStPackagingYuan] = useState("0");
  const [stMinSpendYuan, setStMinSpendYuan] = useState("0");
  const [stThresholdYuan, setStThresholdYuan] = useState("0");
  const [stDiscountYuan, setStDiscountYuan] = useState("0");
  const [stEta, setStEta] = useState("25");

  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    orders: null,
    catalog: null,
    settings: null,
  });

  const storesQuery = useQuery({
    queryKey: ["merchant-stores", user.id],
    queryFn: () => api<MerchantStore[]>("/merchant/stores"),
    refetchInterval: 5000,
  });

  const stores = storesQuery.data ?? [];
  const activeStore =
    stores.find((s) => s.id === selectedStoreId) ?? stores[0] ?? null;
  const activeStoreId = activeStore?.id ?? 0;

  useEffect(() => {
    if (!activeStore) return;
    setSelectedStoreId(activeStore.id);
    setDeliveryMode(activeStore.deliveryMode ?? "SIMULATED");
    setPickupPoint(activeStore.pickupPoint ?? "");
    setStName(activeStore.name);
    setStCategory(activeStore.category);
    setStDesc(activeStore.description);
    setStOpen(activeStore.open);
    setStMode(activeStore.fulfillmentMode);
    setStDeliveryYuan(fenToYuanInput(activeStore.deliveryFee));
    setStPackagingYuan(fenToYuanInput(activeStore.packagingFee));
    setStMinSpendYuan(fenToYuanInput(activeStore.minSpend));
    setStThresholdYuan(fenToYuanInput(activeStore.discountThreshold));
    setStDiscountYuan(fenToYuanInput(activeStore.discountAmount));
    setStEta(String(activeStore.etaMinutes));
  }, [
    activeStore?.id,
    activeStore?.version,
    activeStore?.open,
    activeStore?.fulfillmentMode,
  ]);

  const ordersQuery = useQuery({
    queryKey: ["merchant-orders", user.id, activeStoreId, orderFilter],
    queryFn: () =>
      api<Order[]>(
        `/merchant/stores/${activeStoreId}/orders?status=${orderFilter}`,
      ),
    enabled: activeStoreId > 0 && tab === "orders",
    refetchInterval: 3000,
  });

  const catalogQuery = useQuery({
    queryKey: ["merchant-catalog", user.id, activeStoreId],
    queryFn: () =>
      api<MerchantCatalog>(`/merchant/stores/${activeStoreId}/catalog`),
    enabled: activeStoreId > 0 && tab === "catalog",
  });

  const auditsQuery = useQuery({
    queryKey: ["merchant-audits", user.id, activeStoreId],
    queryFn: () =>
      api<MerchantAuditLog[]>(`/merchant/stores/${activeStoreId}/audit-logs`),
    enabled: activeStoreId > 0 && tab === "settings",
  });

  const mutate = async (fn: () => Promise<void>, successMessage: string) => {
    setBusy(true);
    setErrorMessage("");
    try {
      await fn();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["merchant-stores", user.id] }),
        qc.invalidateQueries({ queryKey: ["merchant-orders", user.id] }),
        qc.invalidateQueries({ queryKey: ["merchant-catalog", user.id] }),
        qc.invalidateQueries({ queryKey: ["merchant-audits", user.id] }),
        onStoreChanged(),
      ]);
      onNotice(successMessage);
    } catch (error) {
      const msg =
        error instanceof ApiError ? error.message : "操作未能完成，请稍后重试";
      setErrorMessage(msg);
      onNotice(msg);
    } finally {
      setBusy(false);
    }
  };

  const quickToggleStore = (patch: Partial<MerchantStore>, message: string) => {
    if (!activeStore) return;
    void mutate(async () => {
      await api(`/merchant/stores/${activeStore.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: patch.name ?? activeStore.name,
          category: patch.category ?? activeStore.category,
          description: patch.description ?? activeStore.description,
          open: patch.open ?? activeStore.open,
          deliveryFee: patch.deliveryFee ?? activeStore.deliveryFee,
          packagingFee: patch.packagingFee ?? activeStore.packagingFee,
          minSpend: patch.minSpend ?? activeStore.minSpend,
          discountThreshold:
            patch.discountThreshold ?? activeStore.discountThreshold,
          discountAmount: patch.discountAmount ?? activeStore.discountAmount,
          etaMinutes: patch.etaMinutes ?? activeStore.etaMinutes,
          fulfillmentMode: patch.fulfillmentMode ?? activeStore.fulfillmentMode,
        }),
      });
    }, message);
  };

  const filteredProducts = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    const list = catalogQuery.data?.products ?? [];
    if (!q) return list;
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q)) ||
        (p.ingredients ?? []).some((item) => item.toLowerCase().includes(q)),
    );
  }, [catalogQuery.data?.products, catalogSearch]);

  const handleTabKeyDown = (e: React.KeyboardEvent, current: TabId) => {
    const order: TabId[] = ["orders", "catalog", "settings"];
    const idx = order.indexOf(current);
    let next: TabId | null = null;
    if (e.key === "ArrowRight") next = order[(idx + 1) % order.length];
    if (e.key === "ArrowLeft")
      next = order[(idx - 1 + order.length) % order.length];
    if (e.key === "Home") next = order[0];
    if (e.key === "End") next = order[order.length - 1];
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  if (storesQuery.isPending) {
    return (
      <div className="merchant-shell">
        <div className="merchant-empty">
          <LoaderCircle className="spin" size={24} />
          <p>正在读取商家店铺信息…</p>
        </div>
      </div>
    );
  }

  if (storesQuery.isError || !activeStore) {
    return (
      <div className="merchant-shell">
        <div className="merchant-empty">
          <CircleAlert size={24} />
          <p>
            {storesQuery.isError
              ? "商家店铺数据暂时无法读取"
              : "当前账号暂未绑定可管理的店铺"}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="merchant-shell">
      <section className="merchant-topbar" aria-label="商家店铺概览">
        <div className="merchant-identity">
          <div className="merchant-thumb">
            <FoodArt kind={activeStore.image} />
          </div>
          <div className="merchant-title-group">
            <div className="merchant-title-row">
              <h1>{activeStore.name}</h1>
              {stores.length > 1 && (
                <select
                  className="merchant-store-select"
                  aria-label="切换管理店铺"
                  value={activeStore.id}
                  onChange={(e) => setSelectedStoreId(Number(e.target.value))}
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              <span
                className={`merchant-badge ${activeStore.open ? "open" : "closed"}`}
              >
                {activeStore.open ? "营业中" : "已打烊"}
              </span>
              <span
                className={`merchant-badge ${activeStore.fulfillmentMode === "MERCHANT" ? "mode-merchant" : "mode-sim"}`}
              >
                {activeStore.fulfillmentMode === "MERCHANT"
                  ? "商家手动接单"
                  : "模拟自动履约"}
              </span>
            </div>
            <div className="merchant-meta-line">
              <span>{activeStore.category}</span>
              <span>起送 {money(activeStore.minSpend)}</span>
              <span>配送 {money(activeStore.deliveryFee)}</span>
              <span>包装 {money(activeStore.packagingFee)}/件</span>
              <span>预计 {activeStore.etaMinutes} 分钟</span>
            </div>
          </div>
        </div>
        <div className="merchant-controls">
          <button
            type="button"
            className="merchant-btn-secondary"
            disabled={busy}
            onClick={() =>
              quickToggleStore(
                { open: !activeStore.open },
                activeStore.open ? "店铺已设为休息中" : "店铺已恢复营业",
              )
            }
          >
            <StoreIcon size={15} />
            {activeStore.open ? "暂停营业" : "恢复营业"}
          </button>
          <button
            type="button"
            className="merchant-btn-secondary"
            disabled={busy}
            onClick={() => {
              const nextMode =
                activeStore.fulfillmentMode === "MERCHANT"
                  ? "SIMULATED"
                  : "MERCHANT";
              quickToggleStore(
                { fulfillmentMode: nextMode },
                nextMode === "MERCHANT"
                  ? "已切换为商家手动接单模式"
                  : "已切回模拟自动履约模式",
              );
            }}
          >
            <ChefHat size={15} />
            {activeStore.fulfillmentMode === "MERCHANT"
              ? "切回模拟履约"
              : "启用商家接单"}
          </button>
        </div>
      </section>

      <section className="merchant-stats-strip" aria-label="经营实时计数">
        <div
          className={`merchant-stat-cell ${activeStore.stats.pendingAccept > 0 ? "urgent" : ""}`}
        >
          <span>待接单</span>
          <strong>{activeStore.stats.pendingAccept}</strong>
        </div>
        <div className="merchant-stat-cell">
          <span>备餐与配送中</span>
          <strong>{activeStore.stats.inProgress}</strong>
        </div>
        <div className="merchant-stat-cell">
          <span>累计已支付单</span>
          <strong>{activeStore.stats.paidOrders}</strong>
        </div>
        <div className="merchant-stat-cell">
          <span>累计成交额</span>
          <strong>{money(activeStore.stats.paidRevenue)}</strong>
        </div>
      </section>

      {errorMessage && (
        <div className="merchant-error-inline" role="alert">
          {errorMessage}
        </div>
      )}

      <div
        className="merchant-tablist"
        role="tablist"
        aria-label="商家工作台模块"
      >
        <button
          ref={(el) => {
            tabRefs.current.orders = el;
          }}
          type="button"
          role="tab"
          id="merchant-tab-orders"
          aria-selected={tab === "orders"}
          className="merchant-tab"
          onClick={() => setTab("orders")}
          onKeyDown={(e) => handleTabKeyDown(e, "orders")}
        >
          <ClipboardList size={16} />
          订单处理
          {activeStore.stats.pendingAccept > 0 && (
            <span className="merchant-tab-count">
              {activeStore.stats.pendingAccept}
            </span>
          )}
        </button>
        <button
          ref={(el) => {
            tabRefs.current.catalog = el;
          }}
          type="button"
          role="tab"
          id="merchant-tab-catalog"
          aria-selected={tab === "catalog"}
          className="merchant-tab"
          onClick={() => setTab("catalog")}
          onKeyDown={(e) => handleTabKeyDown(e, "catalog")}
        >
          <Package size={16} />
          菜单与库存
        </button>
        <button
          ref={(el) => {
            tabRefs.current.settings = el;
          }}
          type="button"
          role="tab"
          id="merchant-tab-settings"
          aria-selected={tab === "settings"}
          className="merchant-tab"
          onClick={() => setTab("settings")}
          onKeyDown={(e) => handleTabKeyDown(e, "settings")}
        >
          <Settings size={16} />
          店铺设置与审计
        </button>
      </div>

      {tab === "orders" && (
        <div
          role="tabpanel"
          aria-labelledby="merchant-tab-orders"
          className="merchant-panel-box"
        >
          {activeStore.fulfillmentMode === "SIMULATED" && (
            <div className="merchant-banner">
              <div className="merchant-banner-copy">
                <CircleAlert size={16} />
                <span>
                  当前处于<strong>模拟自动履约</strong>
                  ，新支付订单会由后台模拟任务自动推进；切为“商家接单”后由本工作台手动接单、备餐与出餐。
                </span>
              </div>
              <button
                type="button"
                className="merchant-btn-primary"
                disabled={busy}
                onClick={() =>
                  quickToggleStore(
                    { fulfillmentMode: "MERCHANT" },
                    "已切换为商家手动接单模式",
                  )
                }
              >
                切至商家接单模式
              </button>
            </div>
          )}

          <div className="merchant-toolbar">
            <div
              className="merchant-filters"
              role="group"
              aria-label="订单筛选"
            >
              {(
                [
                  ["ALL", "全部订单"],
                  ["PENDING_ACCEPT", "待接单"],
                  ["ACTIVE", "备餐与配送"],
                  ["COMPLETED", "已完成 / 已取消"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="merchant-chip"
                  aria-pressed={orderFilter === value}
                  onClick={() => setOrderFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="merchant-btn-secondary"
              onClick={() => void ordersQuery.refetch()}
            >
              <RefreshCw size={14} />
              刷新订单
            </button>
          </div>

          {ordersQuery.isPending ? (
            <div className="merchant-empty">正在读取本店订单…</div>
          ) : (ordersQuery.data ?? []).length === 0 ? (
            <div className="merchant-empty">当前筛选条件下暂无订单。</div>
          ) : (
            <div className="merchant-order-list">
              {(ordersQuery.data ?? []).map((order) => {
                const stateKey =
                  order.paymentState === "PAID"
                    ? order.fulfillmentState
                    : order.paymentState;
                const isMerchantMode =
                  order.deliveryMode === "RIDER" ||
                  activeStore.fulfillmentMode === "MERCHANT";
                return (
                  <article className="merchant-order-row" key={order.id}>
                    <div>
                      <div className="merchant-order-head">
                        <span
                          className={`merchant-badge ${order.paymentState === "PAID" ? "open" : "closed"}`}
                        >
                          {deliveryLabel(order) ??
                            ORDER_STATE_LABEL[stateKey] ??
                            stateKey}
                        </span>
                        <span className="merchant-order-id">
                          #{order.id.slice(0, 8)}
                        </span>
                        <span className="merchant-order-time">
                          下单 {timestamp(order.createdAt)}
                          {order.paidAt
                            ? ` · 付款 ${timestamp(order.paidAt)}`
                            : ""}
                        </span>
                      </div>
                      {order.deliverySummary?.readyAt && (
                        <p className="merchant-order-time">
                          {order.deliverySummary.status === "OPEN"
                            ? "等待领取 " +
                              Math.max(
                                0,
                                Math.floor(
                                  (Date.now() -
                                    Date.parse(order.deliverySummary.readyAt)) /
                                    60000,
                                ),
                              ) +
                              " 分钟"
                            : "出餐 " +
                              timestamp(order.deliverySummary.readyAt)}
                          {order.deliverySummary.claimedAt &&
                            " · 领取 " +
                              timestamp(order.deliverySummary.claimedAt)}
                          {order.deliverySummary.pickedUpAt &&
                            " · 取餐 " +
                              timestamp(order.deliverySummary.pickedUpAt)}
                          {order.deliverySummary.deliveredAt &&
                            " · 送达 " +
                              timestamp(order.deliverySummary.deliveredAt)}
                        </p>
                      )}
                      {order.deliveryTaskId && (
                        <details>
                          <summary>
                            交接编号 · {order.deliveryTaskId.slice(0, 8)}
                          </summary>
                          <code>{order.deliveryTaskId}</code>
                        </details>
                      )}
                      {order.deliveryIssue && (
                        <form
                          className="merchant-form-panel"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const note = String(
                              new FormData(e.currentTarget).get("note") ?? "",
                            ).trim();
                            if (!note) return;
                            void mutate(async () => {
                              await api(
                                `/merchant/stores/${activeStoreId}/orders/${order.id}/delivery-issues/${order.deliveryTaskId}/resolve`,
                                {
                                  method: "POST",
                                  headers: {
                                    "Idempotency-Key": crypto.randomUUID(),
                                  },
                                  body: JSON.stringify({
                                    expectedVersion:
                                      order.deliverySummary?.version,
                                    note,
                                  }),
                                },
                              );
                            }, "配送异常已处理");
                          }}
                        >
                          <strong>骑手上报 · {order.deliveryIssue}</strong>
                          <label>
                            处理结果
                            <input name="note" required maxLength={200} />
                          </label>
                          <button
                            disabled={busy}
                            className="merchant-btn-secondary"
                          >
                            确认恢复配送
                          </button>
                        </form>
                      )}
                      <div className="merchant-order-items">
                        {order.snapshot.items.map((item) => (
                          <div className="merchant-order-item" key={item.skuId}>
                            <span>
                              <strong>{item.name}</strong>
                              <small>
                                {item.skuName} ×{item.quantity} ·{" "}
                                {money(item.price * item.quantity)}
                                {item.note ? ` · 备注：${item.note}` : ""}
                              </small>
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="merchant-order-addr">
                        <MapPin size={14} />
                        <span>
                          {order.snapshot.address.recipient} ·{" "}
                          {order.snapshot.address.detail}
                        </span>
                      </div>
                    </div>
                    <div className="merchant-order-actions">
                      <span className="merchant-order-total">
                        {money(order.total)}
                      </span>
                      {order.paymentState === "PAID" &&
                        order.fulfillmentState === "NOT_STARTED" && (
                          <button
                            type="button"
                            className="merchant-btn-primary"
                            disabled={busy || !isMerchantMode}
                            title={
                              isMerchantMode
                                ? "确认接单"
                                : "请先切为商家接单模式"
                            }
                            onClick={() =>
                              void mutate(
                                async () => {
                                  await api(
                                    `/merchant/stores/${activeStore.id}/orders/${order.id}/accept`,
                                    { method: "POST" },
                                  );
                                },
                                `已接单 #${order.id.slice(0, 8)}`,
                              )
                            }
                          >
                            <Check size={15} />
                            确认接单
                          </button>
                        )}
                      {order.paymentState === "PAID" &&
                        order.fulfillmentState === "ACCEPTED" && (
                          <button
                            type="button"
                            className="merchant-btn-primary"
                            disabled={busy || !isMerchantMode}
                            onClick={() =>
                              void mutate(
                                async () => {
                                  await api(
                                    `/merchant/stores/${activeStore.id}/orders/${order.id}/prepare`,
                                    { method: "POST" },
                                  );
                                },
                                `已开始备餐 #${order.id.slice(0, 8)}`,
                              )
                            }
                          >
                            <ChefHat size={15} />
                            开始备餐
                          </button>
                        )}
                      {order.paymentState === "PAID" &&
                        order.fulfillmentState === "PREPARING" && (
                          <button
                            type="button"
                            className="merchant-btn-primary"
                            disabled={busy || !isMerchantMode}
                            onClick={() =>
                              void mutate(
                                async () => {
                                  await api(
                                    `/merchant/stores/${activeStore.id}/orders/${order.id}/dispatch`,
                                    { method: "POST" },
                                  );
                                },
                                order.deliveryMode === "RIDER"
                                  ? "已出餐，等待骑手领取"
                                  : `已出餐并通知模拟骑手取餐 #${order.id.slice(0, 8)}`,
                              )
                            }
                          >
                            <Truck size={15} />
                            {order.deliveryMode === "RIDER"
                              ? "已出餐，等待骑手"
                              : "出餐交配送"}
                          </button>
                        )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "catalog" && (
        <div
          role="tabpanel"
          aria-labelledby="merchant-tab-catalog"
          className="merchant-panel-box"
        >
          <div className="merchant-toolbar">
            <search>
              <input
                type="search"
                aria-label="筛选本店菜品"
                placeholder="按菜名、分类或标签筛选…"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                style={{ width: 260, padding: "8px 12px", fontSize: 13 }}
              />
            </search>
            <button
              type="button"
              className="merchant-btn-primary"
              onClick={() => setShowNewProduct((v) => !v)}
            >
              <Plus size={15} />
              {showNewProduct ? "收起新增菜品" : "新增菜品"}
            </button>
          </div>

          {showNewProduct && (
            <form
              className="merchant-form-panel"
              aria-labelledby="new-product-heading"
              onSubmit={(e) => {
                e.preventDefault();
                const priceFen = parseYuanToFen(npPriceYuan);
                const onHandNum = /^\d+$/.test(npOnHand.trim())
                  ? Number(npOnHand.trim())
                  : -1;
                if (!priceFen || priceFen < 1) {
                  setErrorMessage("请输入有效的单价（最多两位小数，大于 0）");
                  return;
                }
                if (onHandNum < 0) {
                  setErrorMessage("初始总库存必须是非负整数");
                  return;
                }
                void mutate(async () => {
                  const items = parseIngredientsText(npIngredients);
                  await api(`/merchant/stores/${activeStore.id}/products`, {
                    method: "POST",
                    body: JSON.stringify({
                      name: npName.trim(),
                      description: npDesc.trim(),
                      category: npCategory.trim(),
                      tags: npTags.trim(),
                      image: npImage,
                      active: true,
                      skuName: npSkuName.trim(),
                      price: priceFen,
                      onHand: onHandNum,
                      ingredientsKnown: items.length > 0,
                      ingredients: items,
                    }),
                  });
                  setNpName("");
                  setNpDesc("");
                  setNpIngredients("");
                  setShowNewProduct(false);
                }, `已上架新菜品「${npName.trim()}」`);
              }}
            >
              <h2 id="new-product-heading">新增菜品与初始规格</h2>
              <div className="merchant-form-grid">
                <div className="merchant-field">
                  <label htmlFor="np-name">菜品名称</label>
                  <input
                    id="np-name"
                    value={npName}
                    onChange={(e) => setNpName(e.target.value)}
                    placeholder="例如：黑椒鸡排饭"
                    required
                    maxLength={100}
                  />
                </div>
                <div className="merchant-field">
                  <label htmlFor="np-category">分类</label>
                  <input
                    id="np-category"
                    value={npCategory}
                    onChange={(e) => setNpCategory(e.target.value)}
                    required
                    maxLength={32}
                  />
                </div>
                <div className="merchant-field">
                  <label htmlFor="np-tags">标签（逗号分隔）</label>
                  <input
                    id="np-tags"
                    value={npTags}
                    onChange={(e) => setNpTags(e.target.value)}
                    placeholder="不辣,鸡肉,新品"
                    maxLength={200}
                  />
                </div>
                <div className="merchant-field">
                  <label htmlFor="np-image">图示</label>
                  <select
                    id="np-image"
                    value={npImage}
                    onChange={(e) => setNpImage(e.target.value)}
                  >
                    {IMAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="merchant-field">
                  <label htmlFor="np-sku">初始规格名</label>
                  <input
                    id="np-sku"
                    value={npSkuName}
                    onChange={(e) => setNpSkuName(e.target.value)}
                    required
                    maxLength={64}
                  />
                </div>
                <div className="merchant-field">
                  <label htmlFor="np-price">单价（元）</label>
                  <input
                    id="np-price"
                    inputMode="decimal"
                    value={npPriceYuan}
                    onChange={(e) => setNpPriceYuan(e.target.value)}
                    required
                  />
                </div>
                <div className="merchant-field">
                  <label htmlFor="np-stock">初始总库存</label>
                  <input
                    id="np-stock"
                    inputMode="numeric"
                    value={npOnHand}
                    onChange={(e) => setNpOnHand(e.target.value)}
                    required
                  />
                </div>
                <div className="merchant-field full">
                  <label htmlFor="np-ingredients">
                    声明配料（顿号或逗号分隔，留空视为未声明）
                  </label>
                  <input
                    id="np-ingredients"
                    value={npIngredients}
                    onChange={(e) => setNpIngredients(e.target.value)}
                    placeholder="例如：鸡肉、大米、大豆、蔬菜"
                    maxLength={300}
                  />
                  <div
                    className="merchant-ingredient-chips"
                    role="group"
                    aria-label="常用配料快捷选择"
                  >
                    {COMMON_INGREDIENTS.map((term) => (
                      <button
                        key={term}
                        type="button"
                        className="merchant-ing-chip"
                        aria-pressed={parseIngredientsText(
                          npIngredients,
                        ).includes(term)}
                        onClick={() =>
                          setNpIngredients((prev) =>
                            toggleIngredientText(prev, term),
                          )
                        }
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="merchant-field full">
                  <label htmlFor="np-desc">菜品描述</label>
                  <input
                    id="np-desc"
                    value={npDesc}
                    onChange={(e) => setNpDesc(e.target.value)}
                    placeholder="简述主料、配菜与口味"
                    required
                    maxLength={300}
                  />
                </div>
              </div>
              <div className="merchant-form-actions">
                <button
                  type="button"
                  className="merchant-btn-secondary"
                  onClick={() => setShowNewProduct(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="merchant-btn-primary"
                  disabled={busy}
                >
                  创建并上架
                </button>
              </div>
            </form>
          )}

          {catalogQuery.isPending ? (
            <div className="merchant-empty">正在读取本店菜单与库存…</div>
          ) : filteredProducts.length === 0 ? (
            <div className="merchant-empty">暂无匹配的菜品。</div>
          ) : (
            filteredProducts.map((product) => (
              <ProductBlock
                key={product.id}
                storeId={activeStore.id}
                product={product}
                busy={busy}
                onMutate={(fn, msg) => mutate(fn, msg)}
              />
            ))
          )}
        </div>
      )}

      {tab === "settings" && (
        <div
          role="tabpanel"
          aria-labelledby="merchant-tab-settings"
          className="merchant-panel-box"
        >
          <form
            className="merchant-form-panel"
            onSubmit={(e) => {
              e.preventDefault();
              void mutate(async () => {
                await api(
                  `/merchant/stores/${activeStoreId}/delivery-settings`,
                  {
                    method: "PATCH",
                    body: JSON.stringify({
                      expectedVersion: activeStore.version,
                      deliveryMode,
                      pickupPoint,
                    }),
                  },
                );
              }, "新订单配送设置已保存");
            }}
          >
            <h3>新订单配送</h3>
            <label>
              配送方式
              <select
                value={deliveryMode}
                onChange={(e) =>
                  setDeliveryMode(e.target.value as "SIMULATED" | "RIDER")
                }
              >
                <option value="SIMULATED">模拟配送</option>
                <option
                  value="RIDER"
                  disabled={activeStore.fulfillmentMode !== "MERCHANT"}
                >
                  骑手领取配送
                </option>
              </select>
            </label>
            {activeStore.fulfillmentMode !== "MERCHANT" && (
              <small>启用骑手配送前，请先保存“商家接单”模式。</small>
            )}
            <label>
              门店取餐点
              <input
                value={pickupPoint}
                maxLength={200}
                required={deliveryMode === "RIDER"}
                placeholder="例如：东门一楼 3 号取餐窗"
                onChange={(e) => setPickupPoint(e.target.value)}
              />
            </label>
            <button disabled={busy} className="merchant-btn-primary">
              保存配送设置
            </button>
          </form>
          <form
            className="merchant-form-panel"
            aria-labelledby="store-settings-heading"
            onSubmit={(e) => {
              e.preventDefault();
              const deliveryFee = parseYuanToFen(stDeliveryYuan);
              const packagingFee = parseYuanToFen(stPackagingYuan);
              const minSpend = parseYuanToFen(stMinSpendYuan);
              const discountThreshold = parseYuanToFen(stThresholdYuan);
              const discountAmount = parseYuanToFen(stDiscountYuan);
              const etaMinutes = Number(stEta);
              if (
                deliveryFee === null ||
                packagingFee === null ||
                minSpend === null ||
                discountThreshold === null ||
                discountAmount === null
              ) {
                setErrorMessage("费用字段请输入非负数字（最多两位小数）");
                return;
              }
              if (
                !Number.isInteger(etaMinutes) ||
                etaMinutes < 5 ||
                etaMinutes > 180
              ) {
                setErrorMessage("预计送达时间需在 5–180 分钟之间");
                return;
              }
              void mutate(async () => {
                await api(`/merchant/stores/${activeStore.id}`, {
                  method: "PATCH",
                  body: JSON.stringify({
                    name: stName.trim(),
                    category: stCategory.trim(),
                    description: stDesc.trim(),
                    open: stOpen,
                    deliveryFee,
                    packagingFee,
                    minSpend,
                    discountThreshold,
                    discountAmount,
                    etaMinutes,
                    fulfillmentMode: stMode,
                  }),
                });
              }, "店铺设置已保存并刷新菜单缓存");
            }}
          >
            <h2 id="store-settings-heading">店铺参数与履约设置</h2>
            <div className="merchant-form-grid">
              <div className="merchant-field">
                <label htmlFor="st-name">店铺名称</label>
                <input
                  id="st-name"
                  value={stName}
                  onChange={(e) => setStName(e.target.value)}
                  required
                  maxLength={100}
                />
              </div>
              <div className="merchant-field">
                <label htmlFor="st-cat">店铺品类</label>
                <input
                  id="st-cat"
                  value={stCategory}
                  onChange={(e) => setStCategory(e.target.value)}
                  required
                  maxLength={32}
                />
              </div>
              <div className="merchant-field">
                <label htmlFor="st-eta">预计送达（分钟）</label>
                <input
                  id="st-eta"
                  inputMode="numeric"
                  value={stEta}
                  onChange={(e) => setStEta(e.target.value)}
                  required
                />
              </div>
              <div className="merchant-field">
                <label htmlFor="st-min">起送价（元）</label>
                <input
                  id="st-min"
                  inputMode="decimal"
                  value={stMinSpendYuan}
                  onChange={(e) => setStMinSpendYuan(e.target.value)}
                  required
                />
              </div>
              <div className="merchant-field">
                <label htmlFor="st-delivery">配送费（元/单）</label>
                <input
                  id="st-delivery"
                  inputMode="decimal"
                  value={stDeliveryYuan}
                  onChange={(e) => setStDeliveryYuan(e.target.value)}
                  required
                />
              </div>
              <div className="merchant-field">
                <label htmlFor="st-pkg">包装费（元/件）</label>
                <input
                  id="st-pkg"
                  inputMode="decimal"
                  value={stPackagingYuan}
                  onChange={(e) => setStPackagingYuan(e.target.value)}
                  required
                />
              </div>
              <div className="merchant-field">
                <label htmlFor="st-th">满减门槛（元）</label>
                <input
                  id="st-th"
                  inputMode="decimal"
                  value={stThresholdYuan}
                  onChange={(e) => setStThresholdYuan(e.target.value)}
                  required
                />
              </div>
              <div className="merchant-field">
                <label htmlFor="st-disc">满减立减（元）</label>
                <input
                  id="st-disc"
                  inputMode="decimal"
                  value={stDiscountYuan}
                  onChange={(e) => setStDiscountYuan(e.target.value)}
                  required
                />
              </div>
              <div className="merchant-field">
                <label>营业状态</label>
                <div className="merchant-radio-row">
                  <label className="merchant-radio-label">
                    <input
                      type="radio"
                      name="store-open"
                      checked={stOpen}
                      onChange={() => setStOpen(true)}
                    />
                    营业中
                  </label>
                  <label className="merchant-radio-label">
                    <input
                      type="radio"
                      name="store-open"
                      checked={!stOpen}
                      onChange={() => setStOpen(false)}
                    />
                    休息中
                  </label>
                </div>
              </div>
              <div className="merchant-field">
                <label>履约推进方式</label>
                <div className="merchant-radio-row">
                  <label className="merchant-radio-label">
                    <input
                      type="radio"
                      name="store-mode"
                      checked={stMode === "SIMULATED"}
                      onChange={() => setStMode("SIMULATED")}
                    />
                    模拟自动履约
                  </label>
                  <label className="merchant-radio-label">
                    <input
                      type="radio"
                      name="store-mode"
                      checked={stMode === "MERCHANT"}
                      onChange={() => setStMode("MERCHANT")}
                    />
                    商家手动接单
                  </label>
                </div>
              </div>
              <div className="merchant-field full">
                <label htmlFor="st-desc">店铺简介</label>
                <textarea
                  id="st-desc"
                  value={stDesc}
                  onChange={(e) => setStDesc(e.target.value)}
                  required
                  maxLength={240}
                />
              </div>
            </div>
            <div className="merchant-form-actions">
              <button
                type="submit"
                className="merchant-btn-primary"
                disabled={busy}
              >
                保存店铺设置
              </button>
            </div>
          </form>

          <section className="merchant-form-panel" aria-label="维护审计记录">
            <h3>最近维护审计记录</h3>
            {auditsQuery.isPending ? (
              <p className="hint">正在读取审计记录…</p>
            ) : (auditsQuery.data ?? []).length === 0 ? (
              <p className="hint">
                暂无维护记录，修改菜单、库存或处理订单后将自动留痕。
              </p>
            ) : (
              <div
                className="merchant-table-wrap"
                tabIndex={0}
                role="region"
                aria-label="商家维护审计日志"
              >
                <table className="merchant-table">
                  <thead>
                    <tr>
                      <th scope="col">时间</th>
                      <th scope="col">操作账号</th>
                      <th scope="col">动作</th>
                      <th scope="col">变更摘要</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(auditsQuery.data ?? []).map((log) => (
                      <tr key={log.id}>
                        <td className="merchant-num">
                          {timestamp(log.createdAt)}
                        </td>
                        <td>
                          {log.displayName} ({log.username})
                        </td>
                        <td>
                          <span className="merchant-order-id">
                            {log.action}
                          </span>
                        </td>
                        <td>{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
