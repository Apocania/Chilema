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
  private final LabHooks lab;
  private final int acceptanceDelay, stepDelay;

  public FulfillmentService(
      Db db,
      OrderService orders,
      LabHooks lab,
      @Value("${chilema.acceptance-delay-seconds}") int acceptanceDelay,
      @Value("${chilema.fulfillment-step-seconds}") int stepDelay) {
    this.db = db;
    this.orders = orders;
    this.lab = lab;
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
        && "order.paid".equals(s(event, "type"))
        && lab.simulatedDelivery(n(order, "store_id"), s(order, "delivery_mode"))
        && "PAID".equals(s(order, "payment_state"))
        && "NOT_STARTED".equals(s(order, "fulfillment_state"))
        && order.get("next_run_at") == null) {
      db.fulfillment(orderId, "NOT_STARTED", acceptanceDelay);
    }
    db.receiptDone("simulated-fulfillment", eventId);
  }

  @Transactional(rollbackFor = Exception.class)
  public void advance(String id) {
    var order = db.lockOrder(id);
    if (order == null
        || !lab.simulatedDelivery(n(order, "store_id"), s(order, "delivery_mode"))
        || !"PAID".equals(s(order, "payment_state"))
        || time(order, "next_run_at") == null
        || time(order, "next_run_at").isAfter(db.now())) return;
    String current = s(order, "fulfillment_state");
    String next =
        switch (current) {
          case "NOT_STARTED" -> "ACCEPTED";
          case "ACCEPTED" -> "PREPARING";
          case "PREPARING" -> "DELIVERING";
          case "DELIVERING" -> "COMPLETED";
          default -> null;
        };
    if (next == null) return;
    transition(order, current, next);
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public void accept(String id) {
    transition(db.lockOrder(id), "NOT_STARTED", "ACCEPTED");
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public void prepare(String id) {
    transition(db.lockOrder(id), "ACCEPTED", "PREPARING");
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public void collect(String id) {
    transition(db.lockOrder(id), "PREPARING", "DELIVERING");
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public void complete(String id) {
    transition(db.lockOrder(id), "DELIVERING", "COMPLETED");
  }

  private void transition(Map<String, Object> order, String expected, String next) {
    if (order == null) throw new ApiException(404, "ORDER_NOT_FOUND", "订单不存在");
    ApiException.require(
        lab.simulatedDelivery(n(order, "store_id"), s(order, "delivery_mode")),
        "RIDER_FULFILLMENT",
        "该订单由商家和骑手交接");
    String id = s(order, "id");
    if (next.equals(s(order, "fulfillment_state"))) return;
    ApiException.require(
        "PAID".equals(s(order, "payment_state")) && expected.equals(s(order, "fulfillment_state")),
        "FULFILLMENT_CONFLICT",
        "订单状态已经变化");
    db.fulfillment(id, next, "COMPLETED".equals(next) ? -1 : stepDelay);
    String description =
        switch (next) {
          case "ACCEPTED" -> "模拟店铺已接单";
          case "PREPARING" -> "店铺正在准备你的餐品（模拟）";
          case "DELIVERING" -> "餐品已取走，配送途中（模拟）";
          default -> "订单已模拟送达，祝你好胃口";
        };
    db.historyEvent(id, next, description);
    orders.event(id, "order.status_changed");
  }
}
