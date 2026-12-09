import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import type {
  MerchantProduct,
  MerchantCatalog,
  SpecGroup,
  SpecValues,
} from "@/types";
import {
  SPEC_TYPES,
  SPEC_LABELS,
  SPEC_EXAMPLES,
  specCombinations,
  specKey,
  specName,
} from "@/lib/specifications";
import "@/styles/specifications.css";

type Row = {
  skuId?: number;
  values: SpecValues;
  price: string;
  stock: string;
  enabled: boolean;
};
export default function SpecificationEditor({
  product,
  storeId,
  onSaved,
  onClose,
}: {
  product: MerchantProduct;
  storeId: number;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [groups, setGroups] = useState<SpecGroup[]>(() =>
    structuredClone(product.specGroups ?? []),
  );
  const [overrides, setOverrides] = useState<Record<string, Partial<Row>>>({});
  const [price, setPrice] = useState(
    String(
      (product.skus.find((s) => s.enabled !== false)?.price ?? 2000) / 100,
    ),
  );
  const [stock, setStock] = useState("0");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const ordered = [...groups].sort(
    (a, b) => SPEC_TYPES.indexOf(a.type) - SPEC_TYPES.indexOf(b.type),
  );
  const count = groups.length
    ? groups.reduce((n, g) => n * g.options.length, 1)
    : 0;
  const combinations = specCombinations(ordered);
  const rows = combinations.map((values) => {
    const key = specKey(values),
      name = specName(ordered, values);
    const previous =
      product.skus.find(
        (s) =>
          Object.keys(s.specValues ?? {}).length > 0 &&
          specKey(s.specValues ?? {}) === key,
      ) ??
      product.skus.find(
        (s) => !Object.keys(s.specValues ?? {}).length && s.name === name,
      );
    return {
      skuId: previous?.id,
      values,
      price: String((previous?.price ?? Math.round(Number(price) * 100)) / 100),
      stock: String(previous?.onHand ?? 0),
      enabled: previous?.enabled ?? !product.specVersion,
      ...overrides[key],
    } as Row;
  });
  const patch = (key: string, value: Partial<Row>) =>
    setOverrides((before) => ({
      ...before,
      [key]: { ...before[key], ...value },
    }));
  const invalid =
    !groups.length ||
    groups.some(
      (g) => !g.options.length || g.options.some((o) => !o.label.trim()),
    ) ||
    count > 100;
  return (
    <section className="spec-editor" aria-label={`${product.name} 规格配置`}>
      <h3>配置规格与可售组合</h3>
      <p>
        选择该商品需要的分类，再配置选项。每个可售组合有独立的价格和库存。保存后，未保留的旧规格停止销售，历史订单保留。
      </p>
      <div className="spec-group-editor">
        {SPEC_TYPES.map((type) => {
          const group = groups.find((g) => g.type === type);
          return (
            <fieldset key={type}>
              <legend>
                <label>
                  <input
                    type="checkbox"
                    checked={!!group}
                    disabled={busy}
                    onChange={(e) =>
                      setGroups((before) =>
                        e.target.checked
                          ? [
                              ...before,
                              {
                                type,
                                options: SPEC_EXAMPLES[type].map((label) => ({
                                  id: crypto.randomUUID(),
                                  label,
                                })),
                              },
                            ]
                          : before.filter((g) => g.type !== type),
                      )
                    }
                  />
                  启用{SPEC_LABELS[type]}
                </label>
              </legend>
              {group && (
                <>
                  {group.options.map((o, i) => (
                    <div className="spec-option-editor" key={o.id}>
                      <input
                        aria-label={`${SPEC_LABELS[type]}选项${i + 1}`}
                        value={o.label}
                        maxLength={24}
                        disabled={busy}
                        onChange={(e) =>
                          setGroups((before) =>
                            before.map((g) =>
                              g.type === type
                                ? {
                                    ...g,
                                    options: g.options.map((v) =>
                                      v.id === o.id
                                        ? { ...v, label: e.target.value }
                                        : v,
                                    ),
                                  }
                                : g,
                            ),
                          )
                        }
                      />
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`删除${SPEC_LABELS[type]}选项${i + 1}`}
                        onClick={() =>
                          setGroups((before) =>
                            before.map((g) =>
                              g.type === type
                                ? {
                                    ...g,
                                    options: g.options.filter(
                                      (v) => v.id !== o.id,
                                    ),
                                  }
                                : g,
                            ),
                          )
                        }
                      >
                        移除
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={busy || group.options.length >= 8}
                    onClick={() =>
                      setGroups((before) =>
                        before.map((g) =>
                          g.type === type
                            ? {
                                ...g,
                                options: [
                                  ...g.options,
                                  { id: crypto.randomUUID(), label: "" },
                                ],
                              }
                            : g,
                        ),
                      )
                    }
                  >
                    添加{SPEC_LABELS[type]}选项
                  </button>
                </>
              )}
            </fieldset>
          );
        })}
      </div>
      <div className="spec-batch">
        <label>
          批量售价（元）
          <input
            type="number"
            min="0.01"
            max="10000"
            step="0.01"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </label>
        <label>
          批量总库存
          <input
            type="number"
            min="0"
            max="99999"
            step="1"
            value={stock}
            onChange={(e) => setStock(e.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={busy || invalid}
          onClick={() =>
            setOverrides((before) => ({
              ...before,
              ...Object.fromEntries(
                rows.map((row) => [
                  specKey(row.values),
                  { ...before[specKey(row.values)], price, stock },
                ]),
              ),
            }))
          }
        >
          应用到全部组合
        </button>
      </div>
      <p>
        共 {count} 种组合，上限 100
        种。勾选可售组合；未新增的组合不会占用其他规格的库存。
      </p>
      {count > 100 && <p role="alert">组合超过100种，请减少选项。</p>}
      {rows.length > 0 && (
        <div className="spec-matrix-wrap">
          <table className="spec-matrix">
            <thead>
              <tr>
                <th>可售</th>
                <th>规格组合</th>
                <th>售价（元）</th>
                <th>总库存</th>
                <th>沿用现有规格</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const key = specKey(row.values),
                  name = specName(ordered, row.values);
                return (
                  <tr key={key}>
                    <td>
                      <input
                        aria-label={`销售 ${name}`}
                        type="checkbox"
                        checked={row.enabled}
                        disabled={busy}
                        onChange={(e) =>
                          patch(key, { enabled: e.target.checked })
                        }
                      />
                    </td>
                    <th scope="row">{name}</th>
                    <td>
                      <input
                        aria-label={`售价 ${name}`}
                        type="number"
                        min="0.01"
                        max="10000"
                        step="0.01"
                        value={row.price}
                        disabled={busy}
                        onChange={(e) => patch(key, { price: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`总库存 ${name}`}
                        type="number"
                        min="0"
                        max="99999"
                        step="1"
                        value={row.stock}
                        disabled={busy}
                        onChange={(e) => patch(key, { stock: e.target.value })}
                      />
                    </td>
                    <td>
                      {row.skuId &&
                      Object.keys(
                        product.skus.find((s) => s.id === row.skuId)
                          ?.specValues ?? {},
                      ).length ? (
                        "保留现有组合"
                      ) : (
                        <select
                          aria-label={`沿用规格 ${name}`}
                          value={row.skuId ?? ""}
                          disabled={busy}
                          onChange={(e) => {
                            const sku = product.skus.find(
                              (s) => s.id === Number(e.target.value),
                            );
                            patch(key, {
                              skuId: sku?.id,
                              ...(sku
                                ? {
                                    price: String(sku.price / 100),
                                    stock: String(sku.onHand),
                                  }
                                : {}),
                            });
                          }}
                        >
                          <option value="">创建新规格</option>
                          {product.skus
                            .filter(
                              (s) => !Object.keys(s.specValues ?? {}).length,
                            )
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                        </select>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <div className="merchant-form-actions">
        {error && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const latest = await api<MerchantCatalog>(
                  `/merchant/stores/${storeId}/catalog`,
                );
                qc.setQueriesData<MerchantCatalog>(
                  { queryKey: ["merchant-catalog"] },
                  (current) =>
                    current?.store.id === storeId ? latest : current,
                );
                onClose();
              } catch (e) {
                setError(
                  e instanceof Error ? e.message : "暂时无法读取，请稍后重试",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            重新读取菜单
          </button>
        )}
        <button type="button" disabled={busy} onClick={onClose}>
          收起配置
        </button>
        <button
          type="button"
          className="merchant-btn-primary"
          disabled={busy || invalid}
          onClick={async () => {
            setError("");
            if (
              rows.some(
                (row) =>
                  !/^\d+(\.\d{1,2})?$/.test(row.price) ||
                  Number(row.price) <= 0 ||
                  Number(row.price) > 10000 ||
                  !/^\d+$/.test(row.stock) ||
                  Number(row.stock) > 99999,
              )
            ) {
              setError("请检查价格与库存，库存须为非负整数");
              return;
            }
            setBusy(true);
            try {
              await api(
                `/merchant/stores/${storeId}/products/${product.id}/specifications`,
                {
                  method: "PUT",
                  body: JSON.stringify({
                    version: product.specVersion ?? 0,
                    groups: ordered,
                    variants: rows.map((row) => {
                      const previous = product.skus.find(
                        (s) => s.id === row.skuId,
                      );
                      return {
                        skuId: row.skuId ?? null,
                        values: row.values,
                        price: Math.round(Number(row.price) * 100),
                        onHand: Number(row.stock),
                        enabled: row.enabled,
                        expectedOnHand: previous?.onHand ?? null,
                        skuVersion: previous?.version ?? null,
                      };
                    }),
                  }),
                },
              );
              await onSaved();
              onClose();
            } catch (e) {
              setError(
                e instanceof ApiError && e.uncertain
                  ? "保存结果待确认，请收起配置并重新读取菜单，核对结果后再编辑"
                  : e instanceof Error
                    ? e.message
                    : "保存未完成，请重新读取后重试",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "正在保存…" : "保存规格配置"}
        </button>
      </div>
    </section>
  );
}
