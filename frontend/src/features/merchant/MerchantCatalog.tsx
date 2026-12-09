import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { api } from "@/lib/api";
import type { MerchantCatalog } from "@/types";
import {
  COMMON_INGREDIENTS,
  parseIngredientsText,
  toggleIngredientText,
  parseYuanToFen,
} from "./shared";
import type { MerchantTabProps } from "./shared";
import { ImagePicker } from "@/components/common/ImagePicker";
import { Overlay } from "@/components/ui/Overlay";
import ProductBlock from "./ProductBlock";
export default function MerchantCatalogPanel({
  activeStore,
  user,
  busy,
  mutate,
  setErrorMessage,
}: MerchantTabProps) {
  const activeStoreId = activeStore.id;
  const [showNewProduct, setShowNewProduct] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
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

  const catalogQuery = useQuery({
    queryKey: ["merchant-catalog", user.id, activeStoreId],
    queryFn: () =>
      api<MerchantCatalog>(`/merchant/stores/${activeStoreId}/catalog`),
    enabled: activeStoreId > 0,
  });

  const [category, setCategory] = useState("");
  const filteredProducts = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    const list = (catalogQuery.data?.products ?? []).filter(
      (p) => !category || p.category === category,
    );
    if (!q) return list;
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q)) ||
        (p.ingredients ?? []).some((item) => item.toLowerCase().includes(q)),
    );
  }, [catalogQuery.data?.products, catalogSearch, category]);

  return (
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

      <select
        aria-label="筛选菜品分类"
        value={category}
        onChange={(e) => setCategory(e.target.value)}
      >
        <option value="">全部分类</option>
        {[...new Set(catalogQuery.data?.products.map((p) => p.category))].map(
          (x) => (
            <option key={x}>{x}</option>
          ),
        )}
      </select>
      {showNewProduct && (
        <Overlay title="新增菜品" side close={() => setShowNewProduct(false)}>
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
                <ImagePicker
                  id="np-image"
                  value={npImage}
                  onChange={setNpImage}
                />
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
        </Overlay>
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
  );
}
