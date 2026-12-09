import { ScrollPanel } from "@/components/ui/primitives";
import { useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { Command } from "cmdk";
import { useShop, useMenu } from "@/features/cart/ShopContext";
import { Overlay } from "@/components/ui/Overlay";
export function CommandSearchModal() {
  const s = useShop(),
    menu = useMenu();
  const { pathname } = useLocation(),
    [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(
    pathname === "/" ? (params.get("q") ?? "") : "",
  );
  function search(text: string) {
    setQuery(text);
    if (pathname === "/")
      setParams(
        (old) => {
          const next = new URLSearchParams(old);
          if (text) next.set("q", text);
          else next.delete("q");
          return next;
        },
        { replace: true },
      );
  }
  function go(path: string) {
    s.setSheet(null);
    s.navigate(path);
  }
  return (
    <Overlay title="搜索门店和菜品" close={() => s.setSheet(null)}>
      <Command label="搜索">
        <Command.Input
          value={query}
          onValueChange={search}
          autoFocus
          placeholder="输入店名、菜名或口味"
        />
        <ScrollPanel>
          <Command.List>
            <Command.Empty>没有匹配的结果</Command.Empty>
            <Command.Group heading="附近好店">
              {s.stores.map((st) => (
                <Command.Item
                  key={st.id}
                  value={st.name + st.category}
                  onSelect={() => go("/store/" + st.id)}
                >
                  {st.name}
                  <small>{st.category}</small>
                </Command.Item>
              ))}
            </Command.Group>
            <Command.Group heading="菜品">
              {menu.data?.products.map((p) => (
                <Command.Item
                  key={p.id}
                  value={p.name + p.tags.join("") + p.id}
                  onSelect={() => {
                    go("/store/" + p.storeId);
                    s.choose(p);
                  }}
                >
                  {p.name}
                  <small>
                    {s.stores.find((st) => st.id === p.storeId)?.name}
                  </small>
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>
        </ScrollPanel>
      </Command>
    </Overlay>
  );
}
