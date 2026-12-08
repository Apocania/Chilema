package com.chilema;

import static com.chilema.Data.*;

import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FulfillmentService implements FulfillmentPort {
  private final Db db;
  private final OrderService orders;
  private final int acceptanceDelay, stepDelay;

  public FulfillmentService(
      Db db,
      OrderService orders,
      @Value("${chilema.acceptance-delay-seconds}") int acceptanceDelay,
      @Value("${chilema.fulfillment-step-seconds}") int stepDelay) {
    this.db = db;
    this.orders = orders;
    this.acceptanceDelay = acceptanceDelay;
    this.stepDelay = stepDelay;
  }

  @Transactional(rollbackFor = Exception.class)
  public void consume(Map<String, Object> event) {
    String orderId = s(event, "orderId"), eventId = s(event, "eventId");
    if (orderId == null || eventId == null || s(event, "type") == null)
      throw new IllegalArgumentException("Invalid event");
    var order = db.lockOrder(orderId);
    if (db.receipt("simulated-fulfillment", eventId) > 0) return;
    if (order != null
        && !"RIDER".equals(order.get("delivery_mode"))
        && "order.paid".equals(s(event, "type"))
        && "PAID".equals(s(order, "payment_state"))
        && "NOT_STARTED".equals(s(order, "fulfillment_state"))
        && order.get("next_run_at") == null) {
      String mode = db.storeFulfillmentMode(n(order, "store_id"));
      if (!"MERCHANT".equals(mode)) {
        db.fulfillment(orderId, "NOT_STARTED", acceptanceDelay);
      }
    }
    db.receiptDone("simulated-fulfillment", eventId);
  }

  @Transactional(rollbackFor = Exception.class)
  public void advance(String id) {
    var order = db.lockOrder(id);
    if (order == null
        || "RIDER".equals(order.get("delivery_mode"))
        || !"PAID".equals(s(order, "payment_state"))
        || time(order, "next_run_at") == null
        || time(order, "next_run_at").isAfter(db.now())) return;
    String mode = db.storeFulfillmentMode(n(order, "store_id"));
    String current = s(order, "fulfillment_state");
    if ("MERCHANT".equals(mode) && !"DELIVERING".equals(current)) {
      db.fulfillment(id, current, -1);
      return;
    }
    String next =
        switch (current) {
          case "NOT_STARTED" -> "ACCEPTED";
          case "ACCEPTED" -> "PREPARING";
          case "PREPARING" -> "DELIVERING";
          case "DELIVERING" -> "COMPLETED";
          default -> null;
        };
    if (next == null) return;
    transition(id, current, next, "MERCHANT".equals(mode) ? "模拟骑手已送达，祝你好胃口" : null, -2);
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public void accept(String id) {
    transition(id, "NOT_STARTED", "ACCEPTED", null, -2);
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public void prepare(String id) {
    transition(id, "ACCEPTED", "PREPARING", null, -2);
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public void collect(String id) {
    transition(id, "PREPARING", "DELIVERING", null, -2);
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public void complete(String id) {
    transition(id, "DELIVERING", "COMPLETED", null, -2);
  }

  @Transactional(rollbackFor = Exception.class)
  public void merchantAccept(String id) {
    transition(id, "NOT_STARTED", "ACCEPTED", "商家已接单，准备制作餐品", -1);
  }

  @Transactional(rollbackFor = Exception.class)
  public void merchantPrepare(String id) {
    transition(id, "ACCEPTED", "PREPARING", "商家正在制作你的餐品", -1);
  }

  @Transactional(rollbackFor = Exception.class)
  public void merchantDispatch(String id) {
    transition(id, "PREPARING", "DELIVERING", "商家已出餐，模拟骑手取餐配送中", stepDelay);
  }

  @Transactional(rollbackFor = Exception.class)
  public void readyForRider(String orderId, long merchantId) {
    transition(orderId, "PREPARING", "READY_FOR_PICKUP", "门店已出餐，等待骑手领取", -1);
    String task = id();
    db.createDeliveryTask(task, orderId);
    db.deliveryEvent(task, 1, merchantId, "DISPATCH", null, "OPEN", null);
  }

  public int defaultAcceptanceDelay() {
    return acceptanceDelay;
  }

  private void transition(
      String id, String expected, String next, String customDescription, int delayOverride) {
    var order = db.lockOrder(id);
    if (order == null) throw new ApiException(404, "ORDER_NOT_FOUND", "订单不存在");
    ApiException.require(
        delayOverride == -1 || !"RIDER".equals(order.get("delivery_mode")),
        "RIDER_FULFILLMENT",
        "该订单由商家和骑手交接");
    if (next.equals(s(order, "fulfillment_state"))) return;
    ApiException.require(
        "PAID".equals(s(order, "payment_state")) && expected.equals(s(order, "fulfillment_state")),
        "FULFILLMENT_CONFLICT",
        "订单状态已经变化");
    int delay = delayOverride == -2 ? ("COMPLETED".equals(next) ? -1 : stepDelay) : delayOverride;
    db.fulfillment(id, next, delay);
    String description =
        customDescription != null
            ? customDescription
            : switch (next) {
              case "ACCEPTED" -> "模拟店铺已接单";
              case "PREPARING" -> "店铺正在准备你的餐品（模拟）";
              case "DELIVERING" -> "餐品已取走，配送途中（模拟）";
              default -> "订单已模拟送达，祝你好胃口";
            };
    db.historyEvent(id, next, description);
    orders.event(id, "order.status_changed");
  }
}
