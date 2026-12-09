package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class OrderService {
  private final Db db;
  private final Json json;
  private final ShopService shop;
  private final int ttl;
  private final LabHooks lab;

  public OrderService(
      Db db,
      Json json,
      ShopService shop,
      @Value("${chilema.order-ttl-seconds}") int ttl,
      LabHooks lab) {
    this.db = db;
    this.json = json;
    this.shop = shop;
    this.ttl = ttl;
    this.lab = lab;
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> place(long user, String key, Requests.PlaceOrder request) {
    db.lockUser(user);
    String payload = hash(json.write(request));
    var previous = replay(user, "PLACE_ORDER", key, payload);
    if (previous != null) return previous;
    var quote = db.lockQuote(user, request.quoteId());
    require(quote != null, "QUOTE_NOT_FOUND", "报价不存在，请重新结算");
    var existing = db.orderByQuote(user, request.quoteId());
    if (existing != null) return save(user, "PLACE_ORDER", key, payload, view(existing));
    require(time(quote, "expires_at").isAfter(db.now()), "QUOTE_EXPIRED", "报价已过期，请重新确认费用");
    require("CART".equals(s(quote, "source_type")), "USE_CARD_CHECKOUT", "请从原会话卡片确认付款");
    var cart = db.lockCart(user);
    require(
        n(cart, "version") == request.cartVersion()
            && n(cart, "version") == n(quote, "cart_version"),
        "CART_CHANGED",
        "购物车已变化，请重新结算");
    Long coupon = quote.get("coupon_id") == null ? null : n(quote, "coupon_id");
    var snapshot =
        shop.buildSnapshot(user, cart, coupon, db.address(user, n(quote, "address_id")), true);
    require(
        shop.fingerprint(snapshot).equals(s(quote, "fingerprint")),
        "PRICE_CHANGED",
        "餐品或费用已变化，请重新获取报价");
    return save(user, "PLACE_ORDER", key, payload, createQuoted(user, quote, snapshot));
  }

  /** Called only inside the manual-order or card-checkout transaction. */
  Map<String, Object> createQuoted(
      long user, Map<String, Object> quote, Map<String, Object> snapshot) {
    require(time(quote, "expires_at").isAfter(db.now()), "QUOTE_EXPIRED", "报价已过期，请重新确认费用");
    require(
        shop.fingerprint(snapshot).equals(s(quote, "fingerprint")),
        "PRICE_CHANGED",
        "餐品或费用已变化，请重新获取报价");
    Long coupon = quote.get("coupon_id") == null ? null : n(quote, "coupon_id");
    var store = db.checkoutStore(n(quote, "store_id"));
    require(
        store != null && n(store, "version") == n(snapshot, "storeVersion"),
        "PRICE_CHANGED",
        "门店设置已变化，请重新核价");
    boolean simulated = lab.simulatedDelivery(n(store, "id"), s(store, "delivery_mode"));
    String orderId = id();
    long total = n(fees(snapshot), "total");
    db.order(
        map(
            "id",
            orderId,
            "userId",
            user,
            "storeId",
            n(quote, "store_id"),
            "quoteId",
            s(quote, "id"),
            "total",
            total,
            "snapshot",
            json.write(snapshot),
            "couponId",
            coupon,
            "deliveryMode",
            simulated ? "SIMULATED" : "RIDER",
            "pickupPoint",
            simulated ? null : store.get("pickup_point"),
            "ttl",
            ttl));
    for (var line : json.items(snapshot)) {
      long sku = n(line, "skuId");
      int quantity = (int) n(line, "quantity");
      require(db.reserve(sku, quantity) == 1, "OUT_OF_STOCK", "库存不足，请调整餐品");
      db.reservation(orderId, sku, quantity);
    }
    if (coupon != null) db.couponState(coupon, "HELD", orderId);
    lab.orderCreated(user, orderId);
    if ("CART".equals(s(quote, "source_type"))) {
      db.clearCart(user);
      db.bumpCart(user, null);
    }
    db.historyEvent(orderId, "PENDING_PAYMENT", "订单已提交，等待付款");
    event(orderId, "order.created");
    shop.record(
        user,
        "ORDER_CREATED",
        null,
        map(
            "orderId",
            orderId,
            "total",
            total,
            "scene",
            "checkout",
            "userConfirmed",
            true,
            "sourceType",
            s(quote, "source_type"),
            "sourceId",
            s(quote, "source_id")));
    return view(db.orderById(orderId));
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> pay(long user, String orderId, String key) {
    db.lockUser(user);
    String payload = hash(orderId);
    var previous = replay(user, "PAY_ORDER", key, payload);
    if (previous != null) return previous;
    var order = owned(db.lockOrder(orderId), user);
    if ("PAID".equals(s(order, "payment_state")))
      return save(user, "PAY_ORDER", key, payload, view(db.orderById(orderId)));
    require("PENDING".equals(s(order, "payment_state")), "ORDER_NOT_PAYABLE", "订单当前不可支付");
    require(time(order, "expires_at").isAfter(db.now()), "ORDER_EXPIRED", "订单已到期，请重新下单");
    long amount = n(order, "total_amount");
    db.lockWallet(user);
    require(db.debit(user, amount) == 1, "INSUFFICIENT_BALANCE", "模拟钱包余额不足，可取消订单后重新选餐");
    require(db.paid(orderId) == 1, "ORDER_EXPIRED", "订单已到期，本次不会扣款");
    db.payment(id(), orderId, amount);
    db.appendLedger(user, "PAYMENT", orderId, -amount, db.balance(user));
    for (var reservation : db.reservations(orderId)) {
      require("HELD".equals(s(reservation, "state")), "STOCK_STATE_CONFLICT", "库存预占状态异常");
      require(
          db.consumeStock(n(reservation, "sku_id"), (int) n(reservation, "quantity")) == 1,
          "STOCK_STATE_CONFLICT",
          "库存预占状态异常");
      db.reservationState(orderId, n(reservation, "sku_id"), "CONSUMED");
    }
    if (order.get("coupon_id") != null) db.couponState(n(order, "coupon_id"), "USED", orderId);
    db.historyEvent(orderId, "PAID", "模拟钱包付款成功，等待店铺接单");
    event(orderId, "order.paid");
    var store = db.store(n(order, "store_id"));
    if (store != null
        && bool(store, "auto_accept")
        && "RIDER".equals(s(order, "delivery_mode"))) {
      db.fulfillment(orderId, "ACCEPTED", -1);
      db.historyEvent(orderId, "ACCEPTED", "门店已自动接单，准备制作餐品");
      event(orderId, "order.status_changed");
    }
    shop.record(
        user,
        "PAYMENT_COMPLETED",
        null,
        map("orderId", orderId, "total", amount, "scene", "payment", "userConfirmed", true));
    lab.beforePaymentCommit(user);
    return save(user, "PAY_ORDER", key, payload, view(db.orderById(orderId)));
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> cancel(long user, String orderId, String key) {
    db.lockUser(user);
    String payload = hash(orderId);
    var previous = replay(user, "CANCEL_ORDER", key, payload);
    if (previous != null) return previous;
    var order = owned(db.lockOrder(orderId), user);
    String state = s(order, "payment_state");
    if ("CLOSED".equals(state) || "REFUNDED".equals(state))
      return save(user, "CANCEL_ORDER", key, payload, view(order));
    if ("PENDING".equals(state)) {
      closeHeld(order, "用户取消了待支付订单");
    } else {
      require(
          "PAID".equals(state) && "NOT_STARTED".equals(s(order, "fulfillment_state")),
          "CANNOT_CANCEL",
          "店铺已接单，当前不支持自助取消");
      long amount = n(order, "total_amount");
      db.lockWallet(user);
      var payment = db.paymentByOrder(orderId);
      db.refund(id(), s(payment, "id"), amount);
      db.credit(user, amount);
      db.appendLedger(user, "REFUND", orderId, amount, db.balance(user));
      for (var r : db.reservations(orderId)) {
        require("CONSUMED".equals(s(r, "state")), "STOCK_STATE_CONFLICT", "库存状态异常");
        db.returnStock(n(r, "sku_id"), (int) n(r, "quantity"));
        db.reservationState(orderId, n(r, "sku_id"), "RETURNED");
      }
      if (order.get("coupon_id") != null) db.releaseCoupon(n(order, "coupon_id"), orderId);
      db.orderState(orderId, "REFUNDED", "CANCELLED");
      db.historyEvent(orderId, "REFUNDED", "订单已取消，款项已退回模拟钱包");
      event(orderId, "order.refunded");
      // The durable behavior sequence also wakes database catch-up when MQ is unavailable.
      // Projection treats this as source invalidation, never as a negative taste preference.
      shop.record(user, "ORDER_REFUNDED", null, map("orderId", orderId, "total", amount));
    }
    return save(user, "CANCEL_ORDER", key, payload, view(db.orderById(orderId)));
  }

  @Transactional
  public void expire(String id) {
    var order = db.lockOrder(id);
    if (order != null
        && "PENDING".equals(s(order, "payment_state"))
        && !time(order, "expires_at").isAfter(db.now())) closeHeld(order, "支付超时，库存与优惠券已释放");
  }

  private void closeHeld(Map<String, Object> order, String description) {
    String id = s(order, "id");
    for (var r : db.reservations(id)) {
      require("HELD".equals(s(r, "state")), "STOCK_STATE_CONFLICT", "库存预占状态异常");
      require(
          db.releaseStock(n(r, "sku_id"), (int) n(r, "quantity")) == 1,
          "STOCK_STATE_CONFLICT",
          "库存预占状态异常");
      db.reservationState(id, n(r, "sku_id"), "RELEASED");
    }
    if (order.get("coupon_id") != null) db.releaseCoupon(n(order, "coupon_id"), id);
    db.orderState(id, "CLOSED", "CANCELLED");
    db.historyEvent(id, "CLOSED", description);
    event(id, "order.closed");
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public List<Map<String, Object>> list(long user) {
    return db.orders(user).stream().map(this::view).toList();
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Map<String, Object> get(long user, String id) {
    return view(owned(db.orderById(id), user));
  }

  public Map<String, Object> operation(long user, String operation, String key) {
    var row = db.idempotency(user, operation, key);
    if (row == null) throw new ApiException(404, "OPERATION_UNKNOWN", "暂未查到该请求，可使用同一请求键重试");
    return json.read(s(row, "result"));
  }

  Map<String, Object> view(Map<String, Object> row) {
    return map(
        "id",
        s(row, "id"),
        "storeId",
        n(row, "store_id"),
        "paymentState",
        s(row, "payment_state"),
        "deliveryMode",
        s(row, "delivery_mode"),
        "deliverySummary",
        row.get("task_id") == null
            ? null
            : map(
                "status",
                s(row, "task_status"),
                "version",
                n(row, "task_version"),
                "updatedAt",
                iso(row, "task_updated"),
                "readyAt",
                iso(row, "task_ready"),
                "claimedAt",
                iso(row, "task_claimed"),
                "pickedUpAt",
                iso(row, "task_picked_up"),
                "deliveredAt",
                iso(row, "task_delivered"),
                "hasIssue",
                row.get("issue_note") != null),
        "fulfillmentState",
        s(row, "fulfillment_state"),
        "total",
        n(row, "total_amount"),
        "snapshot",
        json.read(s(row, "snapshot")),
        "createdAt",
        iso(row, "created_at"),
        "expiresAt",
        iso(row, "expires_at"),
        "paidAt",
        iso(row, "paid_at"),
        "version",
        n(row, "version"),
        "history",
        db.history(s(row, "id")).stream()
            .map(
                e ->
                    map(
                        "state",
                        s(e, "state"),
                        "description",
                        s(e, "description"),
                        "at",
                        iso(e, "created_at")))
            .toList());
  }

  private Map<String, Object> owned(Map<String, Object> order, long user) {
    if (order == null || n(order, "user_id") != user)
      throw new ApiException(404, "ORDER_NOT_FOUND", "订单不存在");
    return order;
  }

  private Map<String, Object> replay(long user, String operation, String key, String payload) {
    if (key == null || !key.matches("[A-Za-z0-9_\\-]{8,100}"))
      throw new ApiException(400, "IDEMPOTENCY_KEY_REQUIRED", "请提供 8–100 位的有效请求键");
    var row = db.idempotency(user, operation, key);
    if (row == null) return null;
    require(payload.equals(s(row, "payload_hash")), "IDEMPOTENCY_CONFLICT", "该请求键已用于其他内容");
    return json.read(s(row, "result"));
  }

  private Map<String, Object> save(
      long user, String operation, String key, String payload, Map<String, Object> result) {
    db.idempotencyResult(user, operation, key, payload, json.write(result));
    return result;
  }

  void event(String orderId, String type) {
    String eventId = id();
    db.outbox(
        eventId,
        orderId,
        type,
        json.write(
            map(
                "eventId",
                eventId,
                "orderId",
                orderId,
                "type",
                type,
                "aggregateVersion",
                n(db.orderById(orderId), "version"))));
  }

  @SuppressWarnings("unchecked")
  private Map<String, Object> fees(Map<String, Object> snapshot) {
    return (Map<String, Object>) snapshot.get("fees");
  }
}
