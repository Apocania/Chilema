package com.chilema;

import static com.chilema.Data.*;

import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Source labels and catalog evidence come from the engine, never from model/client claims. */
@Service
public class BehaviorEventService {
  private final Db db;
  private final JdbcTemplate jdbc;
  private final Json json;
  private final boolean labEnvironment;

  public BehaviorEventService(
      Db db, JdbcTemplate jdbc, Json json, @Value("${spring.datasource.url}") String databaseUrl) {
    this.db = db;
    this.jdbc = jdbc;
    this.json = json;
    this.labEnvironment = databaseUrl.contains("/chilema_lab");
  }

  public String origin(long user) {
    return labEnvironment
            || !jdbc.queryForList(
                    "SELECT run_id FROM lab_fixtures WHERE user_id=? OR contender_id=? LIMIT 1",
                    user,
                    user)
                .isEmpty()
        ? "TEST"
        : "REAL_USAGE";
  }

  public static String mealPeriod(LocalDateTime utc) {
    int hour = utc.toInstant(ZoneOffset.UTC).atZone(ZoneId.of("Asia/Shanghai")).getHour();
    return hour < 10 ? "BREAKFAST" : hour < 15 ? "LUNCH" : hour < 21 ? "DINNER" : "LATE_NIGHT";
  }

  public Map<String, Object> productEvidence(long productId) {
    var product = db.product(productId);
    if (product == null) throw new ApiException(400, "INVALID_PRODUCT", "事件餐品不存在");
    return map(
        "productId",
        productId,
        "storeId",
        n(product, "store_id"),
        "storeCategory",
        s(db.store(n(product, "store_id")), "category"),
        "catalogPrice",
        jdbc.queryForObject(
            "SELECT MIN(price) FROM skus WHERE product_id=?", Long.class, productId),
        "category",
        s(product, "category"),
        "tags",
        s(product, "tags"),
        "spiceLevel",
        product.get("spice_level"),
        "ingredientsKnown",
        bool(product, "ingredients_known"),
        "ingredients",
        json.read("{\"items\":" + Objects.toString(product.get("ingredients"), "[]") + "}")
            .get("items"),
        "attributesVersion",
        n(product, "attributes_version"));
  }

  @Transactional
  public int collect(long user, Requests.BehaviorBatch batch) {
    db.lockUser(user);
    LocalDateTime received = db.now();
    int accepted = 0;
    for (var event : batch.events()) {
      if (Duration.between(event.occurredAt(), received.toInstant(ZoneOffset.UTC))
              .abs()
              .compareTo(Duration.ofMinutes(10))
          > 0) throw new ApiException(400, "INVALID_EVENT", "事件时间无效");
      var evidence = productEvidence(event.productId());
      evidence.putAll(
          map(
              "requestId",
              event.requestId(),
              "position",
              event.position(),
              "scene",
              event.scene(),
              "observedPrice",
              event.price(),
              "mealPeriod",
              mealPeriod(LocalDateTime.ofInstant(event.occurredAt(), ZoneOffset.UTC))));
      accepted +=
          append(
              user,
              event.eventId().toString(),
              event.type(),
              event.productId(),
              "HUMAN",
              evidence,
              LocalDateTime.ofInstant(event.occurredAt(), ZoneOffset.UTC));
    }
    return accepted;
  }

  public void record(long user, String type, Long productId, Map<String, Object> supplied) {
    var context = new LinkedHashMap<>(supplied);
    if (productId != null) context.putAll(productEvidence(productId));
    LocalDateTime now = db.now();
    context.put("mealPeriod", mealPeriod(now));
    String actor = "HUMAN";
    if (context.get("orderId") instanceof String orderId) {
      var order = db.orderById(orderId);
      if (order != null) {
        var quote = db.lockQuote(user, s(order, "quote_id"));
        actor = quote != null && "AGENT_DRAFT".equals(s(quote, "source_type")) ? "AGENT" : "HUMAN";
        context.put("items", json.read(s(order, "snapshot")).get("items"));
        context.put("sourceType", actor.equals("AGENT") ? "AGENT_DRAFT" : "CART");
      }
    }
    append(user, id(), type, productId, actor, context, now);
  }

  private int append(
      long user,
      String eventId,
      String type,
      Long productId,
      String actor,
      Map<String, Object> context,
      LocalDateTime occurredAt) {
    String origin = origin(user);
    int inserted =
        jdbc.update(
            "INSERT IGNORE INTO behavior_events"
                + "(event_id,user_id,event_type,product_id,actor_type,data_origin,context,occurred_at)"
                + " VALUES(?,?,?,?,?,?,?,?)",
            eventId,
            user,
            type,
            productId,
            actor,
            origin,
            json.write(context),
            occurredAt);
    if (inserted > 0 && !"EXPOSURE".equals(type) && !"VIEW".equals(type))
      db.outbox(
          eventId,
          eventId,
          "behavior.recorded",
          json.write(map("eventId", eventId, "type", "behavior.recorded", "userId", user)));
    return inserted;
  }
}
