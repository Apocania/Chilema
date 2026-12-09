const root = "/images/food/";
const dishes: Record<number, [string, string]> = {
  101: ["照烧鸡腿", "teriyaki-chicken"],
  102: ["番茄炒蛋", "tomato-egg"],
  103: ["香辣牛肉", "spicy-beef"],
  104: ["菌菇", "mushroom-soup"],
  201: ["鸡胸", "chicken-bowl"],
  202: ["沙拉", "rainbow-salad"],
  203: ["三明治", "avocado-sandwich"],
  301: ["番茄鸡蛋面", "tomato-noodle"],
  302: ["牛肉面", "beef-noodle"],
  303: ["葱油", "scallion-noodle"],
  401: ["奶茶", "jasmine-milk-tea"],
  402: ["青柠", "lime-tea"],
  403: ["司康", "scone"],
};
const stores: Record<number, string> = {
  1: "rice",
  2: "salad",
  3: "noodle",
  4: "tea",
};
const legacy: Record<string, number> = {
  rice: 101,
  tomato: 102,
  beef: 103,
  soup: 104,
  salad: 202,
  sandwich: 203,
  noodle: 301,
  tea: 401,
  lime: 402,
};
export const presets = [
  ...Object.values(dishes).map(([label, slug]) => ({
    label,
    key: slug.replaceAll("-", "_"),
    file: "dish-" + slug,
  })),
  ...[
    ["卤肉饭", "braised-pork"],
    ["咖喱饭", "curry-rice"],
    ["饺子", "dumpling"],
    ["馄饨", "wonton"],
    ["咖啡", "coffee"],
    ["甜品", "dessert"],
  ].map(([label, slug]) => ({
    label,
    key: slug.replaceAll("-", "_"),
    file: "preset-" + slug,
  })),
];
export function safeImageUrl(value: string) {
  if (/^\/images\/(?![^?#]*\.\.)(?:[\w-]+\/)*[\w.-]+$/.test(value)) return true;
  if (!/^https:\/\/[a-z\d.-]+(?::\d{1,5})?(?:[/?#][^\s\\"'<>]*)?$/i.test(value))
    return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}
export type ImageInfo = {
  image?: string;
  productId?: number;
  storeId?: number;
  name?: string;
};
export function foodSource({
  image = "",
  productId,
  storeId,
  name = "",
}: ImageInfo) {
  if (safeImageUrl(image)) return image;
  const chosen = presets.find((p) => p.key === image);
  if (chosen) return root + chosen.file + ".webp";
  if (productId && dishes[productId])
    return root + "dish-" + dishes[productId][1] + ".webp";
  if (storeId && stores[storeId])
    return root + "store-" + stores[storeId] + ".webp";
  const match = Object.values(dishes).find(([term]) => name.includes(term));
  const slug = match?.[1] ?? dishes[legacy[image]]?.[1];
  return slug ? root + "dish-" + slug + ".webp" : undefined;
}
