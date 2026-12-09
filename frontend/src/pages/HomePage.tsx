import { OptionSelect } from "@/components/ui/primitives";
import { useMemo, useState } from "react";
import { Navigate, useSearchParams } from "react-router";
import { motion } from "motion/react";
import useEmblaCarousel from "embla-carousel-react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMenu, useShop } from "@/features/cart/ShopContext";
import { HeroBannerCarousel } from "@/features/catalog/HeroBannerCarousel";
import { StoreCard } from "@/features/catalog/StoreCard";
import { DishCard } from "@/features/catalog/DishCard";
import { EmptyState } from "@/components/common/EmptyState";
const cats = [
  ["全部美食", "preset-curry-rice"],
  ["家常菜", "dish-teriyaki-chicken"],
  ["轻食", "dish-rainbow-salad"],
  ["面食", "dish-beef-noodle"],
  ["饮品", "dish-lime-tea"],
];
export default function HomePage() {
  const s = useShop(),
    menu = useMenu(),
    [params] = useSearchParams(),
    [cat, setCat] = useState("全部美食"),
    [sort, setSort] = useState("综合推荐"),
    [filters, setFilters] = useState<string[]>([]),
    [ref, embla] = useEmblaCarousel({
      align: "start",
      containScroll: "trimSnaps",
    }),
    keyword = params.get("q")?.trim() ?? "";
  const requestId = useMemo(
      () => crypto.randomUUID(),
      [menu.dataUpdatedAt, cat, keyword],
    ),
    products = menu.data?.products ?? [];
  const lab = Number(params.get("labStore"));
  if (
    import.meta.env.VITE_LAB === "true" &&
    Number.isSafeInteger(lab) &&
    lab > 0
  )
    return <Navigate replace to={"/store/" + lab} />;
  function toggle(x: string) {
    setFilters((v) => (v.includes(x) ? v.filter((y) => y !== x) : [...v, x]));
  }
  const visible = s.stores.filter(
    (st) =>
      (cat === "全部美食" || st.category === cat) &&
      (!filters.includes("营业中") || st.open) &&
      (!filters.includes("满减优惠") || st.discountAmount > 0) &&
      (!filters.includes("有可领券") ||
        s.coupons.some(
          (c) => c.storeId === st.id && c.state === "UNCLAIMED",
        )) &&
      (!filters.includes("不辣") ||
        products.some((p) => p.storeId === st.id && p.tags.includes("不辣"))) &&
      (!keyword ||
        (st.name + st.category).includes(keyword) ||
        products.some((p) => p.storeId === st.id && p.name.includes(keyword))),
  );
  const field = (
    {
      配送最快: "etaMinutes",
      起送最低: "minSpend",
      配送费低: "deliveryFee",
    } as const
  )[sort as "配送最快"];
  if (field) visible.sort((a, b) => a[field] - b[field]);
  const dishes = products.filter(
    (p) =>
      visible.some((st) => st.id === p.storeId) &&
      (!filters.includes("不辣") || p.tags.includes("不辣")) &&
      (!keyword ||
        p.name.includes(keyword) ||
        s.stores.find((st) => st.id === p.storeId)?.name.includes(keyword)),
  );
  return (
    <>
      <HeroBannerCarousel />
      <div className="category-grid">
        {cats.map(([label, photo]) => (
          <button
            key={label}
            aria-pressed={label === cat}
            onClick={() => setCat(label)}
          >
            <span>
              <img src={"/images/food/" + photo + ".webp"} alt="" />
              {cat === label && <motion.i layoutId="category-ring" />}
            </span>
            {label}
          </button>
        ))}
      </div>
      <div className="section-title" id="nearby">
        <h2>附近好店</h2>
        <small>
          {keyword && (
            <button
              aria-label="清除搜索"
              className="text-button"
              onClick={() => s.navigate("/")}
            >
              “{keyword}” ×{" "}
            </button>
          )}
          {visible.length} 家门店
        </small>
      </div>
      <div className="filters">
        <OptionSelect
          label="排序"
          value={sort}
          change={setSort}
          options={["综合推荐", "配送最快", "起送最低", "配送费低"]}
        />
        {["营业中", "满减优惠", "有可领券", "不辣"].map((x) => (
          <button
            aria-pressed={filters.includes(x)}
            key={x}
            onClick={() => toggle(x)}
          >
            {x}
          </button>
        ))}
      </div>
      {s.storesQuery.isPending ? (
        <div className="venue-grid">
          {[1, 2, 3].map((n) => (
            <div key={n} className="skeleton venue-photo" />
          ))}
        </div>
      ) : s.storesQuery.isError ? (
        <EmptyState retry={() => void s.storesQuery.refetch()}>
          门店暂时无法加载
        </EmptyState>
      ) : visible.length ? (
        <div className="venue-grid">
          {visible.map((st) => (
            <StoreCard key={st.id} store={st} />
          ))}
        </div>
      ) : (
        <EmptyState>没有符合条件的门店</EmptyState>
      )}
      <div className="section-title">
        <h2>今日人气单品</h2>
        <div>
          <button aria-label="上一组单品" onClick={() => embla?.scrollPrev()}>
            <ChevronLeft />
          </button>
          <button aria-label="下一组单品" onClick={() => embla?.scrollNext()}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="dish-carousel" ref={ref}>
        <div className="carousel-track">
          {dishes.map((p, i) => (
            <DishCard
              compact
              key={p.id}
              p={p}
              index={i}
              requestId={requestId}
              store={s.stores.find((st) => st.id === p.storeId)}
            />
          ))}
        </div>
      </div>
    </>
  );
}
