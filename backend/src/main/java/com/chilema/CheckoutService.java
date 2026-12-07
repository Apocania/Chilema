package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.util.*;
import org.springframework.stereotype.Service;

/** One pricing/availability boundary shared by manual carts and independent agent selections. */
@Service
public class CheckoutService {
  private final Db db;
  private final Json json;

  public CheckoutService(Db db, Json json) {
    this.db = db;
    this.json = json;
  }

  public Map<String, Object> snapshot(
      long user,
      long storeId,
      List<Map<String, Object>> selected,
      Long couponId,
      Map<String, Object> address,
      boolean lock) {
    require(!selected.isEmpty() && selected.size() <= 20, "EMPTY_CART", "请选择 1–20 种餐品");
    if (address == null) throw new ApiException(404, "ADDRESS_NOT_FOUND", "收货地址不存在");
    var store = db.store(storeId);
    require(store != null && bool(store, "is_open"), "STORE_CLOSED", "店铺正在休息");
    var sorted =
        selected.stream()
            .sorted(
                Comparator.comparingLong(x -> n(x, "skuId") != 0 ? n(x, "skuId") : n(x, "sku_id")))
            .toList();
    Set<Long> seen = new HashSet<>();
    List<Map<String, Object>> items = new ArrayList<>();
    List<Pricing.Line> prices = new ArrayList<>();
    List<String> versions = new ArrayList<>();
    for (var line : sorted) {
      long skuId = n(line, "skuId") != 0 ? n(line, "skuId") : n(line, "sku_id");
      long quantity = n(line, "quantity");
      require(seen.add(skuId), "DUPLICATE_SKU", "同一规格请合并数量");
      require(quantity >= 1 && quantity <= 99, "INVALID_QUANTITY", "餐品数量需为 1–99");
      String note = Objects.toString(line.get("note"), "");
      require(note.codePointCount(0, note.length()) <= 160, "INVALID_NOTE", "备注过长");
      var sku = lock ? db.lockSku(skuId) : line;
      require(
          sku != null && bool(sku, "active") && n(sku, "store_id") == storeId,
          "NOT_AVAILABLE",
          "餐品信息已变化或不属于同一家店");
      require(
          n(sku, "available") >= quantity,
          "OUT_OF_STOCK",
          Objects.toString(sku.get("product_name"), "餐品") + "库存不足");
      var specificationGroups = ProductSpecifications.groups(json, sku.get("spec_groups"));
      var specificationValues = ProductSpecifications.values(json, sku.get("spec_values"));
      ProductSpecifications.validateSelection(specificationGroups, specificationValues);
      items.add(
          map(
              "skuId",
              skuId,
              "productId",
              n(sku, "product_id"),
              "category",
              s(sku, "category"),
              "storeCategory",
              s(store, "category"),
              "tags",
              s(sku, "tags"),
              "specValues",
              specificationValues,
              "specGroups",
              specificationGroups,
              "specVersion",
              n(sku, "spec_version"),
              "ingredientsKnown",
              bool(sku, "ingredients_known"),
              "ingredients",
              ingredientList(sku.get("ingredients")),
              "attributesVersion",
              n(sku, "attributes_version"),
              "name",
              s(sku, "product_name"),
              "skuName",
              s(sku, "sku_name"),
              "price",
              n(sku, "price"),
              "quantity",
              quantity,
              "note",
              note,
              "image",
              s(sku, "image")));
      prices.add(new Pricing.Line(n(sku, "price"), (int) quantity));
      versions.add(skuId + ":" + n(sku, "version"));
    }
    long threshold = 0, discount = 0;
    Map<String, Object> appliedCoupon = null;
    if (couponId != null) {
      var coupon = db.lockCoupon(user, couponId);
      require(
          coupon != null
              && n(coupon, "store_id") == storeId
              && "AVAILABLE".equals(s(coupon, "state"))
              && time(coupon, "expires_at").isAfter(db.now()),
          "COUPON_INVALID",
          "优惠券不可用，请重新选择");
      threshold = n(coupon, "threshold_amount");
      discount = n(coupon, "discount_amount");
      // The template name is joined by Db.lockCoupon; used directly by every checkout UI.
      appliedCoupon =
          map(
              "id",
              couponId,
              "name",
              s(coupon, "coupon_name"),
              "threshold",
              threshold,
              "discount",
              discount);
    }
    var totals =
        Pricing.calculate(
            prices,
            n(store, "packaging_fee"),
            n(store, "delivery_fee"),
            n(store, "discount_threshold"),
            n(store, "discount_amount"),
            threshold,
            discount);
    require(totals.subtotal() >= n(store, "min_spend"), "MIN_SPEND", "未达到店铺起送金额");
    if (couponId != null) require(totals.subtotal() >= threshold, "COUPON_THRESHOLD", "未达到优惠券使用门槛");
    return map(
        "storeId",
        storeId,
        "storeName",
        s(store, "name"),
        "storeVersion",
        n(store, "version"),
        "skuVersions",
        versions,
        "items",
        items,
        "address",
        address,
        "couponId",
        couponId,
        "appliedCoupon",
        appliedCoupon,
        "fees",
        map(
            "subtotal",
            totals.subtotal(),
            "packagingFee",
            totals.packagingFee(),
            "deliveryFee",
            totals.deliveryFee(),
            "storeDiscount",
            totals.storeDiscount(),
            "couponDiscount",
            totals.couponDiscount(),
            "total",
            totals.total()),
        "etaMinutes",
        n(store, "eta_minutes"),
        "etaSimulated",
        true);
  }

  private Object ingredientList(Object raw) {
    if (raw == null) return List.of();
    return json.read("{\"items\":" + raw + "}").get("items");
  }
}
