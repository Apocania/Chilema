import { Input, Button, Badge } from "@/components/ui/primitives";
import { useState } from "react";
import { api } from "@/lib/api";
import { useShop } from "@/features/cart/ShopContext";
import { Overlay, Confirmation } from "@/components/ui/Overlay";
import type { Address } from "@/types";
type Fields = Pick<Address, "label" | "recipient" | "detail" | "isDefault">;
export function AddressBook({ selector = false }: { selector?: boolean }) {
  const s = useShop(),
    [edit, setEdit] = useState<Address | "new" | null>(null),
    [remove, setRemove] = useState<Address | null>(null);
  const [form, setForm] = useState<Fields>({
    label: "家",
    recipient: "",
    detail: "",
    isDefault: false,
  });
  function start(a: Address | "new") {
    setForm(
      a === "new"
        ? { label: "家", recipient: "", detail: "", isDefault: false }
        : a,
    );
    setEdit(a);
  }
  async function save(id: number | undefined, data: Fields) {
    const a = await api<Address>("/addresses" + (id ? "/" + id : ""), {
      method: id ? "PATCH" : "POST",
      body: JSON.stringify(data),
    });
    await s.addressQuery.refetch();
    if (a.isDefault || (!id && selector)) s.selectAddress(a.id);
    setEdit(null);
  }
  return (
    <div className="address-book">
      <div className="row-between">
        <h3>收货地址簿</h3>
        <Button variant="secondary" onClick={() => start("new")}>
          新增地址
        </Button>
      </div>
      {s.addressQuery.isError && (
        <button onClick={() => void s.addressQuery.refetch()}>
          重新加载地址
        </button>
      )}
      {s.addresses.map((a) => (
        <article key={a.id} className="surface address-row">
          <h3>
            {a.recipient} <small>{a.label}</small>{" "}
            {a.isDefault && <Badge>默认</Badge>}
          </h3>
          <p>{a.detail}</p>
          <div className="chip-row">
            {selector && (
              <button
                onClick={() => {
                  s.selectAddress(a.id);
                  s.setSheet(null);
                }}
              >
                {s.address?.id === a.id ? "使用此地址（当前）" : "使用此地址"}
              </button>
            )}
            <button onClick={() => start(a)}>编辑</button>
            {!a.isDefault && (
              <button
                disabled={s.busy}
                onClick={() =>
                  void s.run(() => save(a.id, { ...a, isDefault: true }))
                }
              >
                设为默认
              </button>
            )}
            <button
              onClick={() =>
                s.addresses.length === 1
                  ? s.setNotice("请至少保留一个收货地址")
                  : setRemove(a)
              }
            >
              删除
            </button>
          </div>
        </article>
      ))}
      {edit && (
        <Overlay
          title={edit === "new" ? "新增地址" : "编辑地址"}
          close={() => setEdit(null)}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void s.run(() =>
                save(edit === "new" ? undefined : edit.id, form),
              );
            }}
          >
            {(
              [
                ["label", "地址标签", 32],
                ["recipient", "收件人", 64],
                ["detail", "详细地址", 240],
              ] as const
            ).map(([field, label, max]) => (
              <label key={field}>
                {label}
                <Input
                  required
                  maxLength={max}
                  value={form[field]}
                  onChange={(e) =>
                    setForm({ ...form, [field]: e.target.value })
                  }
                />
              </label>
            ))}
            <label>
              <Input
                type="checkbox"
                checked={!!form.isDefault}
                onChange={(e) =>
                  setForm({ ...form, isDefault: e.target.checked })
                }
              />{" "}
              设为默认地址
            </label>
            <button className="primary" disabled={s.busy}>
              保存地址
            </button>
          </form>
        </Overlay>
      )}
      {remove && (
        <Confirmation
          title="删除收货地址"
          message={remove.detail}
          close={() => setRemove(null)}
          confirm={() =>
            void s.run(async () => {
              const list = await api<Address[]>("/addresses/" + remove.id, {
                method: "DELETE",
              });
              s.qc.setQueryData(["addresses", s.user?.id], list);
              setRemove(null);
            })
          }
        />
      )}
    </div>
  );
}
