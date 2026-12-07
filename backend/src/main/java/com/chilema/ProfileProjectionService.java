package com.chilema;

import static com.chilema.Data.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Rebuild a bounded evidence window, so retries and late messages never add votes twice. */
@Service
public class ProfileProjectionService {
  private final PersonalizationStore store;
  private final Db db;
  private final Json json;
  private final BehaviorEventService behavior;
  private final MemoryService memories;

  public ProfileProjectionService(
      PersonalizationStore store,
      Db db,
      Json json,
      BehaviorEventService behavior,
      MemoryService memories) {
    this.store = store;
    this.db = db;
    this.json = json;
    this.behavior = behavior;
    this.memories = memories;
  }

  private record Evidence(String type, String id, double weight, LocalDateTime at) {}

  private static final class Feature {
    String key, value, scene;
    Map<String, Evidence> evidence = new LinkedHashMap<>();

    Feature(String key, String value, String scene) {
      this.key = key;
      this.value = value;
      this.scene = scene;
    }
  }

  @Transactional(rollbackFor = Exception.class)
  public void project(long user) {
    var state = store.state(user, true);
    LocalDateTime now = db.now();
    long boundary = store.boundary(user);
    var events =
        store.list(
            "SELECT * FROM behavior_events WHERE user_id=? AND"
                + " occurred_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 90 DAY) AND event_seq>? AND"
                + " event_seq<=? ORDER BY event_seq",
            user,
            n(state, "learning_after_seq"),
            boundary);
    Map<String, Feature> features = new LinkedHashMap<>();
    for (var event : events) {
      long seq = n(event, "event_seq");
      if (state.get("learning_until_seq") != null && seq > n(state, "learning_until_seq")) continue;
      String origin = s(event, "data_origin");
      // Old fixture events also pass through current server-side provenance classification.
      if ("TEST".equals(behavior.origin(user))) origin = "TEST";
      if (!Objects.equals(origin, s(state, "data_origin"))) continue;
      String type = s(event, "event_type");
      var context = json.read(s(event, "context"));
      LocalDateTime at = time(event, "occurred_at");
      String scene =
          Objects.toString(context.get("mealPeriod"), BehaviorEventService.mealPeriod(at));
      if ("PAYMENT_COMPLETED".equals(type)) {
        var order = db.orderById(s(context, "orderId"));
        if (order == null
            || n(order, "user_id") != user
            || !"PAID".equals(s(order, "payment_state"))) continue;
        var snapshot = json.read(s(order, "snapshot"));
        for (var item : json.items(snapshot)) {
          var info = new LinkedHashMap<>(item);
          info.put("storeId", n(order, "store_id"));
          if (info.get("storeCategory") == null)
            info.put("storeCategory", s(db.store(n(order, "store_id")), "category"));
          add(features, user, seq, scene, info, new Evidence("ORDER", s(order, "id"), 5, at));
        }
      } else if (("CLICK".equals(type) || "ADD_TO_CART".equals(type))
          && "HUMAN".equals(s(event, "actor_type"))) {
        long product = n(event, "product_id");
        context.put("productId", product);
        context.put("signalType", type);
        if (context.get("storeCategory") == null) {
          var catalog = db.product(product);
          if (catalog == null) continue;
          context.put("storeCategory", s(db.store(n(catalog, "store_id")), "category"));
          context.put("storeId", n(catalog, "store_id"));
        }
        add(
            features,
            user,
            seq,
            scene,
            context,
            new Evidence("EVENT", s(event, "event_id"), "CLICK".equals(type) ? 1 : 3, at));
      }
    }
    store.update(
        "UPDATE profile_features SET active=FALSE WHERE user_id=? AND source_type='INFERRED'",
        user);
    for (var f : features.values()) {
      String id =
          PersonalizationStore.stableId(
              user + ":INFERRED:" + f.key + ":" + f.value + ":" + f.scene);
      double weighted = 0;
      LocalDateTime last = LocalDateTime.MIN;
      for (var evidence : f.evidence.values()) {
        double age = Math.max(0, Duration.between(evidence.at, now).toSeconds() / 86400d);
        weighted +=
            evidence.weight
                * ((age <= 7 ? 0.6 * Math.pow(2, -age / 3) : 0) + 0.4 * Math.pow(2, -age / 30));
        if (evidence.at.isAfter(last)) last = evidence.at;
      }
      double score = 1 - Math.exp(-weighted / 5);
      store.update(
          "INSERT INTO"
              + " profile_features(id,user_id,feature_key,feature_value,scene,source_type,score,confidence,evidence_count,observed_at,expires_at)"
              + " VALUES(?,?,?,?,?,'INFERRED',?,?,?,?,?) ON DUPLICATE KEY UPDATE"
              + " active=TRUE,score=VALUES(score),confidence=VALUES(confidence),evidence_count=VALUES(evidence_count),observed_at=VALUES(observed_at),expires_at=VALUES(expires_at)",
          id,
          user,
          f.key,
          f.value,
          f.scene,
          score,
          Math.min(.95, .25 + .1 * f.evidence.size()),
          f.evidence.size(),
          last,
          last.plusDays(90));
      store.update("DELETE FROM profile_feature_evidence WHERE feature_id=?", id);
      for (var e : f.evidence.values())
        store.update(
            "INSERT INTO"
                + " profile_feature_evidence(feature_id,source_type,source_id,contribution,occurred_at)"
                + " VALUES(?,?,?,?,?)",
            id,
            e.type,
            e.id,
            e.weight,
            e.at);
    }
    store.update(
        "DELETE FROM memory_items WHERE user_id=? AND source_type='FEATURE' AND source_id IN(SELECT"
            + " id FROM profile_features WHERE user_id=? AND active=FALSE)",
        user,
        user);
    store.update(
        "UPDATE user_profile_state SET"
            + " projection_revision=projection_revision+1,projected_event_seq=?,projected_at=UTC_TIMESTAMP(6)"
            + " WHERE user_id=?",
        boundary,
        user);
    memories.synchronize(user);
  }

  private void add(
      Map<String, Feature> features,
      long user,
      long seq,
      String scene,
      Map<String, Object> info,
      Evidence evidence) {
    var values = new LinkedHashMap<String, String>();
    if (info.get("storeCategory") != null) values.put("CATEGORY", s(info, "storeCategory"));
    if (n(info, "storeId") > 0) values.put("STORE", Long.toString(n(info, "storeId")));
    if (info.get("spiceLevel") != null) values.put("SPICE", Long.toString(n(info, "spiceLevel")));
    long price = info.get("price") != null ? n(info, "price") : n(info, "catalogPrice");
    if (price > 0)
      values.put("PRICE_BAND", price <= 2000 ? "BUDGET" : price <= 3000 ? "STANDARD" : "PREMIUM");
    for (String scope : new LinkedHashSet<>(List.of("ALL", scene)))
      for (var value : values.entrySet()) {
        if (store.suppressed(user, "FEATURE", value.getKey(), value.getValue(), scope, seq))
          continue;
        String key = value.getKey() + ":" + value.getValue() + ":" + scope;
        var feature =
            features.computeIfAbsent(
                key, k -> new Feature(value.getKey(), value.getValue(), scope));
        String contributionKey =
            "ORDER".equals(evidence.type)
                ? "ORDER:" + evidence.id
                : info.get("productId")
                    + ":"
                    + info.get("signalType")
                    + ":"
                    + evidence.at.withSecond(0).withNano(0);
        feature.evidence.putIfAbsent(contributionKey, evidence);
      }
  }

  @Transactional(rollbackFor = Exception.class)
  public void consume(Map<String, Object> event) {
    String eventId = s(event, "eventId"), type = s(event, "type");
    if (eventId == null || type == null)
      throw new IllegalArgumentException("Invalid profile event");
    Long user = null;
    if ("behavior.recorded".equals(type) && event.get("userId") instanceof Number)
      user = n(event, "userId");
    else if (type.startsWith("order.")) {
      var order = db.orderById(s(event, "orderId"));
      if (order != null) user = n(order, "user_id");
    }
    if (user == null) return;
    store.state(user, true);
    if (db.receipt("profile-projection", eventId) > 0) return;
    project(user);
    db.receiptDone("profile-projection", eventId);
  }

  public List<Long> pendingUsers() {
    return store
        .list(
            "SELECT DISTINCT b.user_id FROM behavior_events b LEFT JOIN user_profile_state s ON"
                + " s.user_id=b.user_id WHERE s.user_id IS NULL OR"
                + " b.event_seq>s.projected_event_seq OR"
                + " s.projected_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 HOUR) ORDER BY b.user_id"
                + " LIMIT 20")
        .stream()
        .map(r -> n(r, "user_id"))
        .toList();
  }
}
