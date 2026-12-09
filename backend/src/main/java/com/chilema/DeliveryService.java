package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class DeliveryService {
  public enum Action {
    CLAIM("OPEN", "ASSIGNED"),
    RELEASE("ASSIGNED", "OPEN"),
    PICKUP("ASSIGNED", "PICKED_UP"),
    DELIVER("PICKED_UP", "DELIVERED"),
    ISSUE("PICKED_UP", "PICKED_UP"),
    RESOLVE("PICKED_UP", "PICKED_UP");
    final String before, after;

    Action(String before, String after) {
      this.before = before;
      this.after = after;
    }
  }

  private final JdbcTemplate jdbc;
  private final Db db;
  private final Json json;
  private final OrderService orders;
  private final SessionService sessions;

  public DeliveryService(
      JdbcTemplate jdbc, Db db, Json json, OrderService orders, SessionService sessions) {
    this.jdbc = jdbc;
    this.db = db;
    this.json = json;
    this.orders = orders;
    this.sessions = sessions;
  }

  private Map<String, Object> one(String sql, Object... args) {
    var rows = jdbc.queryForList(sql, args);
    return rows.isEmpty() ? null : rows.getFirst();
  }

  @Transactional
  public boolean enroll(long user, String password) {
    db.lockUser(user);
    var account = db.account(user);
    if (account == null || !sessions.matches(password, s(account, "password_hash")))
      throw new ApiException(401, "BAD_CREDENTIALS", "当前密码不正确");
    if (db.isRider(user)) return false;
    jdbc.update("INSERT INTO rider_profiles(user_id) VALUES(?)", user);
    db.deleteUserSessions(user);
    return true;
  }

  private static final ZoneId RIDER_ZONE = ZoneId.of("Asia/Shanghai");

  // Handoff timestamps are stored as UTC DATETIME values, irrespective of the JVM time zone.
  private static LocalDateTime todayStartUtc() {
    return LocalDate.now(RIDER_ZONE).atStartOfDay(RIDER_ZONE)
        .withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime();
  }

  public Map<String, Object> profile(long user) {
    var row = one(
        """
        SELECT p.accepting_tasks, COUNT(t.id) AS total_count,
               COUNT(CASE WHEN t.delivered_at >= ? THEN 1 END) AS today_count,
               COALESCE(ROUND(AVG(TIMESTAMPDIFF(SECOND,t.claimed_at,t.delivered_at)) / 60),0) AS avg_minutes,
               (SELECT COUNT(*) FROM delivery_tasks WHERE status='OPEN') AS open_count
        FROM rider_profiles p
        LEFT JOIN delivery_tasks t ON t.rider_id=p.user_id AND t.status='DELIVERED'
        WHERE p.user_id=?
        GROUP BY p.user_id,p.accepting_tasks
        """,
        todayStartUtc(), user);
    if (row == null) throw new ApiException(403, "RIDER_REQUIRED", "请先开通骑手资格");
    return map(
        "acceptingTasks", bool(row, "accepting_tasks"),
        "todayDeliveredCount", n(row, "today_count"),
        "totalDeliveredCount", n(row, "total_count"),
        "avgDeliveryMinutes", n(row, "avg_minutes"),
        "openHallCount", n(row, "open_count"));
  }

  @Transactional
  public Map<String, Object> availability(long user, boolean accepting) {
    jdbc.update("UPDATE rider_profiles SET accepting_tasks=? WHERE user_id=?", accepting, user);
    return profile(user);
  }

  // These are the only fields needed by the hall and history. Private details are selected in current().
  private static final String TASK_COLUMNS = """
      SELECT t.id,t.version,t.status,t.created_at,t.claimed_at,t.picked_up_at,t.delivered_at,
             o.pickup_point_snapshot,o.snapshot->>'$.storeName' AS store_name,
             COALESCE(NULLIF(st.image,''),'rice') AS store_image,
             JSON_LENGTH(o.snapshot,'$.items') AS item_kinds,
             (SELECT SUM(line.qty) FROM JSON_TABLE(o.snapshot,'$.items[*]'
               COLUMNS(qty INT PATH '$.quantity')) AS line) AS total_quantity,
             CAST(COALESCE(o.snapshot->>'$.fees.deliveryFee','0') AS SIGNED) AS delivery_fee,
             CAST(COALESCE(o.snapshot->>'$.etaMinutes','25') AS SIGNED) AS eta_minutes
      """;
  private static final String FROM_TASK = """
       FROM delivery_tasks t JOIN orders o ON o.id=t.order_id
       LEFT JOIN stores st ON st.id=o.store_id
      """;

  public Map<String, Object> page(long user, boolean history, String cursor) {
    return page(user, history, cursor, "all");
  }

  public Map<String, Object> page(long user, boolean history, String cursor, String range) {
    var args = new ArrayList<Object>();
    String condition;
    String sort;
    if (history) {
      condition = "t.rider_id=? AND t.status='DELIVERED'";
      args.add(user);
      if ("today".equalsIgnoreCase(range)) {
        condition += " AND t.delivered_at >= ?";
        args.add(todayStartUtc());
      }
      if (cursor != null) {
        condition +=
            " AND (t.delivered_at,t.id)<(SELECT delivered_at,id FROM delivery_tasks WHERE id=? AND"
                + " rider_id=?)";
        args.add(cursor);
        args.add(user);
      }
      sort = "t.delivered_at DESC,t.id DESC";
    } else {
      condition = "t.status='OPEN'";
      if (cursor != null) {
        condition +=
            " AND (t.created_at,t.id)>(SELECT created_at,id FROM delivery_tasks WHERE id=?)";
        args.add(cursor);
      }
      sort = "t.created_at,t.id";
    }
    var rows =
        jdbc.queryForList(
            TASK_COLUMNS + FROM_TASK + " WHERE " + condition + " ORDER BY " + sort + " LIMIT 21",
            args.toArray());
    var items = rows.stream().limit(20).map(this::summary).toList();
    return map("items", items, "nextCursor", rows.size() > 20 ? s(rows.get(19), "id") : null);
  }

  private Map<String, Object> summary(Map<String, Object> row) {
    String id = s(row, "id");
    var claimed = time(row, "claimed_at");
    var delivered = time(row, "delivered_at");
    long kinds = n(row, "item_kinds");
    return map(
        "id", id,
        "shortId", id.substring(0, 8).toUpperCase(Locale.ROOT),
        "storeImage", s(row, "store_image"),
        "totalQuantity", Math.max(kinds, n(row, "total_quantity")),
        "deliveryFee", n(row, "delivery_fee"),
        "etaMinutes", n(row, "eta_minutes"),
        "durationMinutes", claimed == null || delivered == null
            ? null : Math.max(1, Duration.between(claimed, delivered).toMinutes()),
        "version",
        n(row, "version"),
        "status",
        s(row, "status"),
        "storeName",
        s(row, "store_name"),
        "pickupPoint",
        s(row, "pickup_point_snapshot"),
        "itemKinds",
        kinds,
        "createdAt",
        iso(row, "created_at"),
        "claimedAt",
        iso(row, "claimed_at"),
        "pickedUpAt",
        iso(row, "picked_up_at"),
        "deliveredAt",
        iso(row, "delivered_at"));
  }

  @Transactional(readOnly = true)
  public Map<String, Object> current(long user) {
    var row =
        one(
            TASK_COLUMNS
                + ",o.snapshot,t.issue_note,(SELECT e.note FROM delivery_task_events e WHERE e.task_id=t.id AND"
                + " e.action='RESOLVE' ORDER BY e.task_version DESC LIMIT 1) resolution_note"
                + FROM_TASK
                + " WHERE t.active_rider_id=?",
            user);
    if (row == null) return map("task", null);
    var task = summary(row);
    var snapshot = json.read(s(row, "snapshot"));
    task.put("address", snapshot.get("address"));
    task.put("issue", row.get("issue_note"));
    task.put("resolution", row.get("issue_note") == null ? row.get("resolution_note") : null);
    task.put(
        "items",
        json.items(snapshot).stream()
            .map(
                line ->
                    map(
                        "skuId",
                        n(line, "skuId"),
                        "name",
                        s(line, "name"),
                        "skuName",
                        s(line, "skuName"),
                        "quantity",
                        n(line, "quantity"),
                        "note", s(line, "note"),
                        "image", s(line, "image")))
            .toList());
    var events = jdbc.queryForList(
        """
        SELECT action,from_status,to_status,note,created_at
        FROM delivery_task_events WHERE task_id=? AND task_version<=? ORDER BY task_version
        """,
        s(row, "id"), n(row, "version"));
    task.put("events", events.stream().map(event -> map(
        "action", s(event, "action"),
        "fromStatus", s(event, "from_status"),
        "toStatus", s(event, "to_status"),
        "note", s(event, "note"),
        "at", iso(event, "created_at"))).toList());
    return map("task", task);
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> act(
      long actor, String taskId, Action action, long expectedVersion, String note, String key) {
    var rider = one("SELECT * FROM rider_profiles WHERE user_id=? FOR UPDATE", actor);
    if (rider == null) throw new ApiException(403, "RIDER_REQUIRED", "请先开通骑手资格");
    return execute(actor, rider, null, null, taskId, action, expectedVersion, note, key);
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> resolve(
      long actor,
      long storeId,
      String orderId,
      String taskId,
      long expectedVersion,
      String note,
      String key) {
    db.lockUser(actor);
    if (db.ownsStore(actor, storeId) == 0)
      throw new ApiException(403, "STORE_FORBIDDEN", "仅本店商家可处理");
    return execute(
        actor, null, storeId, orderId, taskId, Action.RESOLVE, expectedVersion, note, key);
  }

  private Map<String, Object> execute(
      long actor,
      Map<String, Object> rider,
      Long storeId,
      String merchantOrder,
      String taskId,
      Action action,
      long version,
      String note,
      String key) {
    if (key == null || !key.matches("[A-Za-z0-9_-]{8,100}"))
      throw new ApiException(400, "IDEMPOTENCY_KEY_REQUIRED", "请提供有效请求键");
    note = note == null ? "" : note.strip();
    if ((action == Action.ISSUE || action == Action.RELEASE || action == Action.RESOLVE)
        && note.isBlank()) throw new ApiException(400, "REASON_REQUIRED", "请填写原因或处理结果");
    String operation = "RIDER_" + action.name();
    String payload =
        hash(
            json.canonical(
                map(
                    "task",
                    taskId,
                    "version",
                    version,
                    "note",
                    note,
                    "store",
                    storeId,
                    "order",
                    merchantOrder)));
    var previous = db.idempotency(actor, operation, key);
    if (previous != null) {
      require(payload.equals(s(previous, "payload_hash")), "IDEMPOTENCY_CONFLICT", "请求键已用于不同操作");
      return json.read(s(previous, "result"));
    }
    // Read the immutable association, then serialize all handoffs on order -> task.
    var link = one("SELECT order_id FROM delivery_tasks WHERE id=?", taskId);
    if (link == null) throw missing();
    String orderId = s(link, "order_id");
    var order = db.lockOrder(orderId);
    var task = one("SELECT * FROM delivery_tasks WHERE id=? FOR UPDATE", taskId);
    if (storeId != null) {
      if (!orderId.equals(merchantOrder) || n(order, "store_id") != storeId) throw missing();
    } else if (action != Action.CLAIM && n(task, "rider_id") != actor) throw missing();

    require(
        "PAID".equals(order.get("payment_state")) && "RIDER".equals(order.get("delivery_mode")),
        "ORDER_NOT_DELIVERABLE",
        "订单当前不可配送");
    String phase = action.before.equals("PICKED_UP") ? "DELIVERING" : "READY_FOR_PICKUP";
    require(
        phase.equals(order.get("fulfillment_state"))
            && action.before.equals(task.get("status"))
            && n(task, "version") == version,
        "TASK_CHANGED",
        "任务已更新，请查看最新状态");
    switch (action) {
      case CLAIM -> {
        require(bool(rider, "accepting_tasks"), "RIDER_OFFLINE", "请先开启接单");
        require(
            one("SELECT id FROM delivery_tasks WHERE active_rider_id=?", actor) == null,
            "RIDER_BUSY",
            "请先完成当前任务");
        jdbc.update(
            "UPDATE delivery_tasks SET rider_id=?,claimed_at=UTC_TIMESTAMP(6),status='ASSIGNED'"
                + " WHERE id=?",
            actor,
            taskId);
      }
      case RELEASE ->
          jdbc.update(
              "UPDATE delivery_tasks SET rider_id=NULL,claimed_at=NULL,status='OPEN' WHERE id=?",
              taskId);
      case PICKUP -> {
        jdbc.update(
            "UPDATE delivery_tasks SET picked_up_at=UTC_TIMESTAMP(6),status='PICKED_UP' WHERE id=?",
            taskId);
      }
      case DELIVER -> {
        require(task.get("issue_note") == null, "ISSUE_OPEN", "请先由商家处理配送异常");
        jdbc.update(
            "UPDATE delivery_tasks SET delivered_at=UTC_TIMESTAMP(6),status='DELIVERED' WHERE id=?",
            taskId);
      }
      case ISSUE -> {
        require(task.get("issue_note") == null, "ISSUE_OPEN", "已有待处理异常");
        jdbc.update("UPDATE delivery_tasks SET issue_note=? WHERE id=?", note, taskId);
      }
      case RESOLVE -> {
        require(task.get("issue_note") != null, "NO_OPEN_ISSUE", "该问题已处理");
        jdbc.update("UPDATE delivery_tasks SET issue_note=NULL WHERE id=?", taskId);
        db.insertMerchantAudit(actor, storeId, "RESOLVE_DELIVERY", "ORDER", orderId, "已处理配送异常");
      }
    }
    jdbc.update(
        "UPDATE delivery_tasks SET version=version+1,updated_at=UTC_TIMESTAMP(6) WHERE id=?",
        taskId);
    db.deliveryEvent(
        taskId,
        version + 1,
        actor,
        action.name(),
        action.before,
        action.after,
        note.isEmpty() ? null : note);
    String nextPhase = switch (action) {
      case PICKUP -> "DELIVERING";
      case DELIVER -> "COMPLETED";
      default -> phase;
    };
    db.fulfillment(orderId, nextPhase, -1);
    switch (action) {
      case CLAIM -> db.historyEvent(orderId, "RIDER_ASSIGNED", "骑手已接单，正在前往取餐");
      case RELEASE -> db.historyEvent(orderId, "RIDER_RELEASED", "门店正在等待骑手重新领取");
      case PICKUP -> db.historyEvent(orderId, nextPhase, "骑手已取餐，配送中");
      case DELIVER -> db.historyEvent(orderId, nextPhase, "骑手已确认送达");
      case ISSUE -> db.historyEvent(orderId, "DELIVERY_ISSUE", "骑手已上报配送异常，等待门店处理");
      case RESOLVE -> db.historyEvent(orderId, "DELIVERY_RESOLVED", "门店已处理异常，骑手继续配送");
    }
    orders.event(orderId, "order.status_changed");
    var receipt =
        map(
            "taskId",
            taskId,
            "action",
            action.name(),
            "resultingState",
            action.after,
            "resultingVersion",
            version + 1);
    db.idempotencyResult(actor, operation, key, payload, json.write(receipt));
    return receipt;
  }

  private ApiException missing() {
    return new ApiException(404, "TASK_NOT_FOUND", "配送任务不存在或归属已变化");
  }
}
