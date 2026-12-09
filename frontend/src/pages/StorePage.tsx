import { FeePopover } from "@/components/ui/primitives";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { Clock, MapPin } from "lucide-react";
import { useMenu, useShop } from "@/features/cart/ShopContext";
import { CartPanel } from "@/features/cart/CartPanel";
import { DishCard } from "@/features/catalog/DishCard";
import { FoodImage } from "@/components/common/FoodImage";
import { EmptyState } from "@/components/common/EmptyState";
import { money } from "@/lib/api";
export default function StorePage() {
  const id = Number(useParams().storeId),
    s = useShop(),
    menu = useMenu(id),
    st = s.stores.find((st) => st.id === id) ?? menu.data?.store,
    [query, setQuery] = useState(""),
    [active, setActive] = useState(""),
    list = useRef<HTMLDivElement>(null),
    clickedCategory = useRef<string | null>(null);
  const products = menu.data?.products ?? [],
    requestId = useMemo(
      () => crypto.randomUUID(),
      [menu.dataUpdatedAt, query, id],
    );
  const groups = useMemo(() => {
    const items = products.filter((p) =>
      [p.name, ...p.tags, ...(p.ingredients ?? [])].some((x) =>
        x.includes(query),
      ),
    );
    return [...new Set(items.map((p) => p.category))].map((name) => ({
      name,
      items: items.filter((p) => p.category === name),
    }));
  }, [products, query]);
  useEffect(() => {
    const sections = Array.from(
      list.current?.querySelectorAll<HTMLElement>("[data-category]") ?? [],
    );
    clickedCategory.current = null;
    function followScroll() {
      if (clickedCategory.current || !sections.length) return;
      const atEnd =
        window.scrollY > 0 &&
        Math.ceil(window.scrollY + window.innerHeight) >=
          document.documentElement.scrollHeight;
      const current = atEnd
        ? sections[sections.length - 1]
        : ([...sections]
            .reverse()
            .find((section) => section.getBoundingClientRect().top <= 130) ??
          sections[0]);
      setActive(current.dataset.category ?? "");
    }
    function resumeTracking() {
      clickedCategory.current = null;
    }
    function handleKey(event: KeyboardEvent) {
      if (
        [
          "ArrowUp",
          "ArrowDown",
          "PageUp",
          "PageDown",
          "Home",
          "End",
          " ",
        ].includes(event.key)
      )
        resumeTracking();
    }
    const observer = new IntersectionObserver(followScroll, {
      rootMargin: "-88px 0px -50% 0px",
    });
    sections.forEach((section) => observer.observe(section));
    window.addEventListener("scrollend", followScroll);
    window.addEventListener("wheel", resumeTracking, { passive: true });
    window.addEventListener("touchmove", resumeTracking, { passive: true });
    window.addEventListener("pointerdown", resumeTracking, { passive: true });
    window.addEventListener("keydown", handleKey);
    return () => {
      observer.disconnect();
      window.removeEventListener("scrollend", followScroll);
      window.removeEventListener("wheel", resumeTracking);
      window.removeEventListener("touchmove", resumeTracking);
      window.removeEventListener("pointerdown", resumeTracking);
      window.removeEventListener("keydown", handleKey);
    };
  }, [groups]);
  if (menu.isError)
    return (
      <EmptyState retry={() => void menu.refetch()}>
        门店菜单暂不可用
      </EmptyState>
    );
  if (!st) return <div className="skeleton store-cover" />;
  return (
    <>
      <Link className="back" to="/">
        ← 返回全部好店
      </Link>
      <section className="store-cover">
        <FoodImage eager storeId={id} image={st.image} name={st.name} />
        <div>
          <small>
            {st.open ? "营业中" : "休息中"} · {st.category}
          </small>
          <h1>{st.name}</h1>
          <p>{st.description}</p>
          <span>
            <Clock size={15} />
            {st.etaMinutes} 分钟 <MapPin size={15} /> 起送 {money(st.minSpend)}{" "}
            · 配送 {money(st.deliveryFee)} · 包装 {money(st.packagingFee)}{" "}
            <FeePopover>配送费按订单收取，包装费按餐品份数计算。</FeePopover>
          </span>
        </div>
      </section>
      <div className="store-tickets">
        {s.coupons
          .filter(
            (c) =>
              c.storeId === id && ["AVAILABLE", "UNCLAIMED"].includes(c.state),
          )
          .map((c) => (
            <button
              key={c.id}
              disabled={s.busy || c.state !== "UNCLAIMED"}
              onClick={() => void s.run(() => s.claim(c))}
            >
              <strong>{money(c.discount)}</strong>
              <span>
                {c.name}
                <small>满 {money(c.threshold)} 可用</small>
              </span>
              <b>{c.state === "AVAILABLE" ? "已领 · 结算可用" : "一键领券"}</b>
            </button>
          ))}
      </div>
      <div className="store-grid">
        <nav className="category-rail">
          {groups.map(({ name }, i) => (
            <button
              key={name}
              aria-current={(active || groups[0]?.name) === name}
              onClick={() => {
                clickedCategory.current = name;
                setActive(name);
                document.getElementById("cat-" + i)?.scrollIntoView({
                  behavior: matchMedia("(prefers-reduced-motion: reduce)")
                    .matches
                    ? "instant"
                    : "smooth",
                });
              }}
            >
              {name}
            </button>
          ))}
        </nav>
        <div ref={list} className="store-menu">
          <input
            value={query}
            aria-label="店内搜索"
            placeholder="搜索菜名、标签或配料"
            onChange={(e) => setQuery(e.target.value)}
          />
          {groups.map(({ name, items }, i) => (
            <section key={name} id={"cat-" + i} data-category={name}>
              <h2>{name}</h2>
              {items.map((p, j) => (
                <DishCard
                  key={p.id}
                  p={p}
                  index={j}
                  requestId={requestId}
                  store={st}
                />
              ))}
            </section>
          ))}
          {!groups.length && <EmptyState>没有匹配的餐品</EmptyState>}
        </div>
        <aside className="store-cart surface">
          <CartPanel />
        </aside>
      </div>
    </>
  );
}
