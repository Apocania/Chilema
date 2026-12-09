import { useState } from "react";
import { Utensils } from "lucide-react";
import { foodSource, type ImageInfo } from "@/lib/food-images";
import { cn } from "@/lib/utils";
export function FoodImage({
  className,
  name = "",
  eager = false,
  ...info
}: ImageInfo & { className?: string; eager?: boolean }) {
  const src = foodSource({ ...info, name });
  const [loaded, setLoaded] = useState(""),
    [failed, setFailed] = useState("");
  const fallback = !src || failed === src;
  return (
    <span
      className={cn(
        "food-image",
        fallback ? "food-fallback" : loaded !== src ? "skeleton" : "",
        className,
      )}
    >
      {fallback ? (
        <Utensils aria-label={name || "餐品"} size={28} />
      ) : (
        <img
          src={src}
          alt={name}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onLoad={() => setLoaded(src)}
          onError={() => setFailed(src)}
        />
      )}
    </span>
  );
}
