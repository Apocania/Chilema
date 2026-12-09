import { useEffect, useState } from "react";
import { money } from "@/lib/api";
import type { Product, SpecValues } from "@/types";
import { SPEC_LABELS } from "@/lib/specifications";
import "@/styles/specifications.css";

export default function SkuSelector({
  product,
  skuId,
  onChange,
}: {
  product: Product;
  skuId: number;
  onChange: (id: number) => void;
}) {
  const groups = product.specGroups ?? [];
  const [values, setValues] = useState<SpecValues>(
    () => product.skus.find((s) => s.id === skuId)?.specValues ?? {},
  );
  useEffect(() => {
    if (skuId > 0)
      setValues(product.skus.find((s) => s.id === skuId)?.specValues ?? {});
  }, [skuId, product.id]);
  if (!groups.length)
    return (
      <>
        <label className="field-label">选择规格</label>
        <div className="sku-list">
          {product.skus.map((s) => (
            <button
              key={s.id}
              disabled={s.available === 0}
              className={skuId === s.id ? "selected" : ""}
              onClick={() => onChange(s.id)}
            >
              <span>
                {s.name}
                {s.available === 0 ? " · 售罄" : ""}
              </span>
              <b>{money(s.price)}</b>
            </button>
          ))}
        </div>
      </>
    );
  function choose(index: number, id: string) {
    const next = { ...values, [groups[index].type]: id };
    for (let i = index + 1; i < groups.length; i++) {
      const prefix = groups.slice(0, i + 1);
      if (
        !product.skus.some(
          (s) =>
            s.available > 0 &&
            prefix.every(
              (g) => !next[g.type] || s.specValues?.[g.type] === next[g.type],
            ),
        )
      )
        delete next[groups[i].type];
    }
    setValues(next);
    const selected = product.skus.find(
      (s) =>
        s.available > 0 &&
        groups.every(
          (g) => next[g.type] && s.specValues?.[g.type] === next[g.type],
        ),
    );
    onChange(selected?.id ?? 0);
  }
  const current = product.skus.find((s) => s.id === skuId);
  return (
    <div className="sku-configurator">
      {groups.map((g, index) => (
        <fieldset key={g.type}>
          <legend>{SPEC_LABELS[g.type]}</legend>
          <div className="spec-choice-list">
            {g.options.map((o) => {
              const available = product.skus.some(
                (s) =>
                  s.available > 0 &&
                  s.specValues?.[g.type] === o.id &&
                  groups
                    .slice(0, index)
                    .every(
                      (prior) =>
                        !values[prior.type] ||
                        s.specValues?.[prior.type] === values[prior.type],
                    ),
              );
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={values[g.type] === o.id}
                  disabled={!available}
                  onClick={() => choose(index, o.id)}
                >
                  {o.label}
                  {!available ? " · 暂不可选" : ""}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      <p className="spec-selection" role="status">
        {current ? (
          <>
            {current.name}
            <strong>{money(current.price)}</strong>
          </>
        ) : (
          "请选择完整规格组合"
        )}
      </p>
    </div>
  );
}
