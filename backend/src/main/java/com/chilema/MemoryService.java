package com.chilema;

import static com.chilema.Data.*;

import java.util.*;
import org.springframework.stereotype.Service;

/** Typed, source-linked memories. No model extraction, embedding credentials or hidden storage. */
@Service
public class MemoryService {
  private final PersonalizationStore store;
  private final Db db;
  private final Json json;
  private final BehaviorEventService behavior;

  public MemoryService(
      PersonalizationStore store, Db db, Json json, BehaviorEventService behavior) {
    this.store = store;
    this.db = db;
    this.json = json;
    this.behavior = behavior;
  }

  public void synchronize(long user) {
    var state = store.state(user, false);
    for (var feature : store.features(user)) {
      if ("INFERRED".equals(s(feature, "source_type")) && n(feature, "evidence_count") < 2)
        continue;
      if (store.suppressed(
          user,
          "FEATURE",
          s(feature, "feature_key"),
          s(feature, "feature_value"),
          s(feature, "scene"),
          Long.MAX_VALUE)) continue;
      var value =
          map(
              "key",
              s(feature, "feature_key"),
              "value",
              s(feature, "feature_value"),
              "scene",
              s(feature, "scene"),
              "source",
              s(feature, "source_type"),
              "evidenceCount",
              n(feature, "evidence_count"));
      String summary =
          ("EXPLICIT".equals(s(feature, "source_type")) ? "你确认的偏好：" : "有效行为显示的偏好：")
              + label(s(feature, "feature_key"))
              + " "
              + display(s(feature, "feature_key"), s(feature, "feature_value"));
      put(
          user,
          "PREFERENCE",
          summary,
          value,
          "FEATURE",
          s(feature, "id"),
          feature.get("observed_at"),
          feature.get("expires_at"),
          n(state, "control_revision"));
    }
    // Current order state revokes a refunded/cancelled episode even while learning is paused.
    store.update(
        "DELETE m FROM memory_items m LEFT JOIN orders o ON o.id=m.source_id AND"
            + " o.user_id=m.user_id WHERE m.user_id=? AND m.source_type='ORDER' AND (o.id IS NULL"
            + " OR o.payment_state<>'PAID')",
        user);
    store.update(
        "DELETE m FROM memory_items m LEFT JOIN profile_features f ON f.id=m.source_id AND"
            + " f.user_id=m.user_id WHERE m.user_id=? AND m.source_type='FEATURE' AND (f.id IS NULL"
            + " OR f.active=FALSE OR (f.source_type='INFERRED' AND f.evidence_count<2))",
        user);
    if (!Objects.equals(behavior.origin(user), s(state, "data_origin"))) return;
    var orders =
        store.list(
            "SELECT DISTINCT o.*,b.event_seq FROM orders o JOIN behavior_events b ON"
                + " b.user_id=o.user_id AND b.event_type='PAYMENT_COMPLETED' AND"
                + " JSON_UNQUOTE(JSON_EXTRACT(b.context,'$.orderId'))=o.id WHERE o.user_id=? AND"
                + " o.payment_state='PAID' AND o.paid_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 90"
                + " DAY) AND b.event_seq>? AND (? IS NULL OR b.event_seq<=?) ORDER BY o.paid_at"
                + " DESC LIMIT 100",
            user,
            n(state, "learning_after_seq"),
            state.get("learning_until_seq"),
            state.get("learning_until_seq"));
    for (var order : orders) {
      if (store.suppressed(user, "MEMORY", "ORDER", s(order, "id"), "ALL", n(order, "event_seq")))
        continue;
      var snapshot = json.read(s(order, "snapshot"));
      var items =
          json.items(snapshot).stream()
              .map(
                  item ->
                      map(
                          "skuId",
                          n(item, "skuId"),
                          "productId",
                          n(item, "productId"),
                          "name",
                          s(item, "name"),
                          "quantity",
                          n(item, "quantity")))
              .toList();
      var value =
          map(
              "scene",
              BehaviorEventService.mealPeriod(time(order, "paid_at")),
              "storeId",
              n(order, "store_id"),
              "storeName",
              s(snapshot, "storeName"),
              "items",
              items,
              "historicalTotal",
              n(order, "total_amount"));
      String names = String.join("、", items.stream().limit(3).map(i -> s(i, "name")).toList());
      put(
          user,
          "SELECTION_EPISODE",
          "你曾确认并付款：" + names + "（历史选择，重买需要重新报价）",
          value,
          "ORDER",
          s(order, "id"),
          order.get("paid_at"),
          time(order, "paid_at").plusDays(90),
          n(state, "control_revision"));
    }
  }

  private void put(
      long user,
      String kind,
      String summary,
      Map<String, Object> value,
      String source,
      String sourceId,
      Object observed,
      Object expiry,
      long revision) {
    String id = PersonalizationStore.stableId(user + ":" + kind + ":" + sourceId);
    store.update(
        "INSERT INTO"
            + " memory_items(id,user_id,kind,summary,value_json,source_type,source_id,observed_at,expires_at,created_revision)"
            + " VALUES(?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE"
            + " summary=VALUES(summary),value_json=VALUES(value_json),observed_at=VALUES(observed_at),expires_at=VALUES(expires_at),active=TRUE,created_revision=VALUES(created_revision)",
        id,
        user,
        kind,
        summary,
        value == null ? "{}" : json.write(value),
        source,
        sourceId,
        observed,
        expiry,
        revision);
  }

  public List<Map<String, Object>> list(long user) {
    store.state(user, false);
    return store
        .list(
            "SELECT * FROM memory_items WHERE user_id=? AND active=TRUE AND (expires_at IS NULL OR"
                + " expires_at>UTC_TIMESTAMP(6)) ORDER BY observed_at DESC,id LIMIT 100",
            user)
        .stream()
        .filter(m -> valid(user, m))
        .map(this::view)
        .toList();
  }

  private boolean valid(long user, Map<String, Object> memory) {
    if ("ORDER".equals(s(memory, "source_type"))) {
      var order = db.orderById(s(memory, "source_id"));
      return order != null
          && n(order, "user_id") == user
          && "PAID".equals(s(order, "payment_state"))
          && !store.suppressed(
              user, "MEMORY", "ORDER", s(memory, "source_id"), "ALL", Long.MAX_VALUE);
    }
    var feature =
        store.one(
            "SELECT * FROM profile_features WHERE id=? AND user_id=? AND active=TRUE"
                + " AND (expires_at IS NULL OR expires_at>UTC_TIMESTAMP(6))",
            s(memory, "source_id"),
            user);
    return feature != null
        && (!"INFERRED".equals(s(feature, "source_type")) || n(feature, "evidence_count") >= 2)
        && !store.suppressed(
            user,
            "FEATURE",
            s(feature, "feature_key"),
            s(feature, "feature_value"),
            s(feature, "scene"),
            Long.MAX_VALUE);
  }

  private Map<String, Object> view(Map<String, Object> row) {
    return map(
        "id",
        s(row, "id"),
        "kind",
        s(row, "kind"),
        "summary",
        s(row, "summary"),
        "data",
        json.read(s(row, "value_json")),
        "sourceType",
        s(row, "source_type"),
        "sourceId",
        s(row, "source_id"),
        "observedAt",
        iso(row, "observed_at"),
        "expiresAt",
        iso(row, "expires_at"));
  }

  public List<Map<String, Object>> recall(long user, String scene, String query) {
    return recall(user, scene, query, "ALL");
  }

  public List<Map<String, Object>> recall(long user, String scene, String query, String kind) {
    if (query == null
        || query.length() > 100
        || !Set.of("ALL", "BREAKFAST", "LUNCH", "DINNER", "LATE_NIGHT").contains(scene))
      throw new ApiException(400, "INVALID_MEMORY_QUERY", "记忆查询参数无效");
    var state = store.state(user, false);
    if (!bool(state, "personalization_enabled")) return List.of();
    var matches =
        new ArrayList<>(
            list(user).stream()
                .filter(
                    m -> {
                      @SuppressWarnings("unchecked")
                      var data = (Map<String, Object>) m.get("data");
                      String scope = s(data, "scene");
                      return ("ALL".equals(kind) || kind.equals(s(m, "kind")))
                          && ("ALL".equals(scene) || "ALL".equals(scope) || scene.equals(scope));
                    })
                .toList());
    matches.sort(
        Comparator.<Map<String, Object>>comparingInt(
                m -> {
                  @SuppressWarnings("unchecked")
                  var data = (Map<String, Object>) m.get("data");
                  int rank = "EXPLICIT".equals(s(data, "source")) ? 4 : 0;
                  if (!query.isBlank() && s(m, "summary").contains(query)) rank += 2;
                  if (scene.equals(s(data, "scene"))) rank++;
                  return -rank;
                })
            .thenComparing(m -> s(m, "observedAt"), Comparator.reverseOrder())
            .thenComparing(m -> s(m, "id")));
    var result = new ArrayList<Map<String, Object>>();
    var seen = new HashSet<String>();
    int chars = 0;
    for (var memory : matches) {
      @SuppressWarnings("unchecked")
      var data = (Map<String, Object>) memory.get("data");
      String identity =
          "PREFERENCE".equals(s(memory, "kind"))
              ? data.get("key") + ":" + data.get("value")
              : s(memory, "id");
      if (!seen.add(identity)) continue;
      int size = json.write(memory).length();
      if (result.size() >= 5 || chars + size > 5000) break;
      result.add(memory);
      chars += size;
    }
    return result;
  }

  public List<Map<String, Object>> resolve(long user, List<String> ids) {
    if (ids.size() > 5 || new HashSet<>(ids).size() != ids.size())
      throw new ApiException(400, "INVALID_MEMORY_QUERY", "最多引用五条不同记忆");
    var result = new ArrayList<Map<String, Object>>();
    for (String id : ids) {
      var row =
          store.one(
              "SELECT * FROM memory_items WHERE id=? AND user_id=? AND active=TRUE"
                  + " AND (expires_at IS NULL OR expires_at>UTC_TIMESTAMP(6))",
              id,
              user);
      if (row == null || !valid(user, row))
        throw new ApiException(404, "MEMORY_NOT_FOUND", "记忆已失效或不属于当前用户");
      result.add(view(row));
    }
    return result;
  }

  public static String label(String key) {
    return switch (key) {
      case "CATEGORY" -> "类目";
      case "STORE" -> "店铺";
      case "SPICE_MAX" -> "默认辣度上限";
      case "SPICE" -> "常选辣度";
      case "PRICE_MAX" -> "常用餐费";
      case "PRICE_BAND" -> "价格区间";
      case "EXCLUDE_INGREDIENT" -> "排除食材";
      default -> "餐食偏好";
    };
  }

  private String display(String key, String value) {
    if ("STORE".equals(key)) {
      var shop = db.store(Long.parseLong(value));
      return shop == null ? "历史店铺" : s(shop, "name");
    }
    if ("SPICE".equals(key) || "SPICE_MAX".equals(key))
      return List.of("不辣", "微辣", "中辣", "重辣").get(Integer.parseInt(value));
    if ("PRICE_MAX".equals(key))
      return new java.math.BigDecimal(value).movePointLeft(2).toPlainString() + "元";
    if ("PRICE_BAND".equals(key))
      return Map.of("BUDGET", "20元及以内", "STANDARD", "20–30元", "PREMIUM", "30元以上")
          .getOrDefault(value, value);
    return value;
  }
}
