package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ShopService {
  final Db db;
  final Json json;
  private final int quoteTtl;
  private final LabHooks lab;

  public ShopService(
      Db db, Json json, @Value("${chilema.quote-ttl-seconds}") int quoteTtl, LabHooks lab) {
    this.db = db;
    this.json = json;
    this.quoteTtl = quoteTtl;
    this.lab = lab;
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Map<String, Object> cart(long user) {
    var c = db.cart(user);
    return map(
        "version",
        n(c, "version"),
        "storeId",
        c.get("store_id"),
        "items",
        db.cartItems(user).stream().map(this::item).toList());
  }

  Map<String, Object> item(Map<String, Object> row) {
    return map(
        "skuId",
        n(row, "sku_id"),
        "productId",
        n(row, "product_id"),
        "name",
        s(row, "product_name"),
        "skuName",
        s(row, "sku_name"),
        "price",
        n(row, "price"),
        "quantity",
        n(row, "quantity"),
        "note",
        s(row, "note"),
        "image",
        s(row, "image"),
        "available",
        n(row, "available"));
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> change(long user, Requests.CartChange request) {
    db.lockUser(user);
    var c = db.lockCart(user);
    require(n(c, "version") == request.version(), "CART_CHANGED", "购物车已更新，请刷新后重试");
    long previousQuantity =
        db.cartItems(user).stream()
            .filter(i -> n(i, "sku_id") == request.skuId())
            .mapToLong(i -> n(i, "quantity"))
            .findFirst()
            .orElse(0);
    if (request.quantity() == 0) {
      db.removeItem(user, request.skuId());
      db.bumpCart(user, db.cartItems(user).isEmpty() ? null : n(c, "store_id"));
      return cart(user);
    }
    var sku = db.lockSku(request.skuId());
    require(sku != null && bool(sku, "active"), "NOT_AVAILABLE", "菜品暂不可售");
    long store = n(sku, "store_id");
    require(bool(db.store(store), "is_open"), "STORE_CLOSED", "店铺正在休息");
    if (c.get("store_id") != null && n(c, "store_id") != store) {
      require(request.replaceStore(), "DIFFERENT_STORE", "购物车中已有其他店铺餐品，请确认后清空切换");
      db.clearCart(user);
    }
    require(n(sku, "available") >= request.quantity(), "OUT_OF_STOCK", "菜品库存不足，请调整数量");
    db.putItem(
        user, request.skuId(), request.quantity(), request.note() == null ? "" : request.note());
    db.bumpCart(user, store);
    record(
        user,
        request.quantity() > previousQuantity ? "ADD_TO_CART" : "CART_UPDATED",
        n(sku, "product_id"),
        map(
            "skuId",
            request.skuId(),
            "quantity",
            request.quantity(),
            "quantityDelta",
            request.quantity() - previousQuantity,
            "scene",
            "cart",
            "price",
            n(sku, "price")));
    return cart(user);
  }

  @Transactional
  public Map<String, Object> clear(long user, long version) {
    db.lockUser(user);
    var c = db.lockCart(user);
    require(n(c, "version") == version, "CART_CHANGED", "购物车已更新");
    db.clearCart(user);
    db.bumpCart(user, null);
    return cart(user);
  }

  @Transactional
  public List<Map<String, Object>> claim(long user, long id) {
    db.lockUser(user);
    require(db.couponTemplate(id) != null, "COUPON_EXPIRED", "优惠券不存在或已过期");
    db.claim(user, id);
    return coupons(user, null);
  }

  public List<Map<String, Object>> coupons(long user, Long store) {
    var now = db.now();
    return db.coupons(user, store).stream()
        .map(
            r ->
                map(
                    "id",
                    n(r, "id"),
                    "storeId",
                    n(r, "store_id"),
                    "name",
                    s(r, "name"),
                    "threshold",
                    n(r, "threshold_amount"),
                    "discount",
                    n(r, "discount_amount"),
                    "expiresAt",
                    iso(r, "expires_at"),
                    "userCouponId",
                    r.get("user_coupon_id"),
                    "state",
                    time(r, "expires_at").isBefore(now)
                            && !Set.of("HELD", "USED")
                                .contains(s(r, "state") == null ? "" : s(r, "state"))
                        ? "EXPIRED"
                        : r.getOrDefault("state", "UNCLAIMED")))
        .toList();
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> quote(long user, Requests.Quote request) {
    db.lockUser(user);
    var c = db.lockCart(user);
    var address = db.address(user, request.addressId());
    if (address == null) throw new ApiException(404, "ADDRESS_NOT_FOUND", "收货地址不存在");
    var snapshot = buildSnapshot(user, c, request.couponId(), address, true);
    String quoteId = id();
    db.quote(
        map(
            "id",
            quoteId,
            "userId",
            user,
            "storeId",
            n(c, "store_id"),
            "version",
            n(c, "version"),
            "addressId",
            request.addressId(),
            "couponId",
            request.couponId(),
            "fingerprint",
            fingerprint(snapshot),
            "snapshot",
            json.write(snapshot),
            "ttl",
            quoteTtl));
    lab.quoteCreated(user, quoteId);
    return map(
        "quoteId",
        quoteId,
        "cartVersion",
        n(c, "version"),
        "expiresAt",
        iso(db.lockQuote(user, quoteId), "expires_at"),
        "snapshot",
        snapshot);
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> renewQuote(long user, String originalQuote) {
    db.lockUser(user);
    var old = db.lockQuote(user, originalQuote);
    if (old == null) throw new ApiException(404, "QUOTE_NOT_FOUND", "报价不存在");
    return quote(
        user,
        new Requests.Quote(
            n(old, "address_id"), old.get("coupon_id") == null ? null : n(old, "coupon_id")));
  }

  Map<String, Object> buildSnapshot(
      long user,
      Map<String, Object> cart,
      Long couponId,
      Map<String, Object> address,
      boolean lock) {
    var lines = db.cartItems(user);
    require(!lines.isEmpty(), "EMPTY_CART", "先选几道喜欢的菜吧");
    var store = db.store(n(cart, "store_id"));
    require(store != null && bool(store, "is_open"), "STORE_CLOSED", "店铺正在休息");
    List<Map<String, Object>> items = new ArrayList<>();
    List<Pricing.Line> prices = new ArrayList<>();
    List<String> versions = new ArrayList<>();
    for (var line : lines) {
      var sku = lock ? db.lockSku(n(line, "sku_id")) : line;
      require(
          sku != null && bool(sku, "active") && n(sku, "store_id") == n(cart, "store_id"),
          "NOT_AVAILABLE",
          "餐品信息已变化");
      require(
          n(sku, "available") >= n(line, "quantity"),
          "OUT_OF_STOCK",
          s(line, "product_name") + "库存不足");
      var view = item(line);
      view.put("price", n(sku, "price"));
      view.remove("available");
      items.add(view);
      prices.add(new Pricing.Line(n(sku, "price"), (int) n(line, "quantity")));
      versions.add(n(sku, "sku_id") + ":" + n(sku, "version"));
    }
    long threshold = 0, discount = 0;
    if (couponId != null) {
      var coupon = db.lockCoupon(user, couponId);
      require(
          coupon != null
              && n(coupon, "store_id") == n(cart, "store_id")
              && "AVAILABLE".equals(s(coupon, "state"))
              && time(coupon, "expires_at").isAfter(db.now()),
          "COUPON_INVALID",
          "优惠券不可用，请重新选择");
      threshold = n(coupon, "threshold_amount");
      discount = n(coupon, "discount_amount");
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
        n(store, "id"),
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
        "couponId",
        couponId,
        "etaMinutes",
        n(store, "eta_minutes"),
        "etaSimulated",
        true);
  }

  String fingerprint(Map<String, Object> snapshot) {
    return hash(json.canonical(snapshot));
  }

  void record(long user, String type, Long productId, Map<String, Object> context) {
    db.behavior(
        map(
            "id",
            id(),
            "userId",
            user,
            "type",
            type,
            "productId",
            productId,
            "actor",
            "HUMAN",
            "origin",
            "REAL_USAGE",
            "context",
            json.write(context),
            "occurredAt",
            db.now()));
  }
}
