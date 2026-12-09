import useEmblaCarousel from "embla-carousel-react";
import { useEffect, useState } from "react";
import { ArrowRight, Sparkles } from "lucide-react";
import { useShop } from "@/features/cart/ShopContext";
export function HeroBannerCarousel() {
  const s = useShop(),
    [ref, carousel] = useEmblaCarousel({ loop: true }),
    [index, setIndex] = useState(0);
  useEffect(() => {
    if (!carousel) return;
    const change = () => setIndex(carousel.selectedScrollSnap());
    carousel.on("select", change);
    return () => {
      carousel.off("select", change);
    };
  }, [carousel]);
  return (
    <section className="hero-bento">
      <div className="hero-carousel" ref={ref}>
        <div className="carousel-track">
          {["lunch-feast", "ai-assistant"].map((image, i) => (
            <div className="hero-slide" key={image}>
              <img alt="" src={"/images/food/banner-" + image + ".webp"} />
              <div className="hero-copy">
                <h1>{i ? "今天想吃什么？" : "今日好饭"}</h1>
                <p>
                  {i
                    ? "按你的口味和预算，搭配这一餐。"
                    : "附近好店的招牌菜，领券再点单。"}
                </p>
                <button
                  onClick={() =>
                    i
                      ? s.assistant()
                      : document
                          .getElementById("nearby")
                          ?.scrollIntoView({ block: "start" })
                  }
                >
                  {i ? "问问选餐助手" : "逛附近好店"}
                  <ArrowRight size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className="slide-dots">
          {[0, 1].map((n) => (
            <button
              key={n}
              aria-label={"切换到第" + (n + 1) + "张横幅"}
              aria-pressed={index === n}
              onClick={() => carousel?.scrollTo(n)}
            />
          ))}
        </div>
      </div>
      <aside className="inspiration">
        <Sparkles size={24} />
        <h2>AI 帮你点餐</h2>
        <div>
          {["25元不辣午饭", "低卡轻食沙拉", "面食配神券"].map((x) => (
            <button key={x} onClick={() => s.assistant(x)}>
              {x} ↗
            </button>
          ))}
        </div>
      </aside>
    </section>
  );
}
