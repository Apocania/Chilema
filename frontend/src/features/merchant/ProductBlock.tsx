import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { MerchantProduct, MerchantSku } from "@/types";
import {
  COMMON_INGREDIENTS,
  parseIngredientsText,
  toggleIngredientText,
  fenToYuanInput,
  parseYuanToFen,
} from "./shared";
import { FoodImage } from "@/components/common/FoodImage";
import { ImagePicker } from "@/components/common/ImagePicker";
import { Overlay } from "@/components/ui/Overlay";
import { Switch } from "@/components/ui/Switch";
import SpecificationEditor from "@/features/merchant/SpecificationEditor";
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

export default function ProductBlock({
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
            <FoodImage
              image={product.image}
              productId={product.id}
              name={product.name}
            />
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
          <Switch
            aria-label={"上下架 " + product.name}
            checked={product.active}
            type="button"
            disabled={busy}
            onCheckedChange={() =>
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
          />
        </div>
      </div>

      {editing && (
        <Overlay title="编辑菜品" side close={() => setEditing(false)}>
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
                await api(
                  `/merchant/stores/${storeId}/products/${product.id}`,
                  {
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
                  },
                );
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
                <ImagePicker
                  id={"product-image-" + product.id}
                  value={image}
                  onChange={setImage}
                />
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
        </Overlay>
      )}

      {configuring && (
        <Overlay title="配置多维规格" side close={() => setConfiguring(false)}>
          <SpecificationEditor
            key={`${product.id}:${product.specVersion ?? 0}`}
            product={product}
            storeId={storeId}
            onClose={() => setConfiguring(false)}
            onSaved={async () => {
              await onMutate(async () => {}, "规格配置已保存，菜单已更新");
            }}
          />
        </Overlay>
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
