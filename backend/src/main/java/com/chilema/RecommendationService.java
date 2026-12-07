package com.chilema;

import static com.chilema.Data.*;

import java.time.Duration;
import java.util.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

@Service
public class RecommendationService {
  private final PersonalizationStore store;
  private final Db db;
  private final CatalogService catalog;
  private final PreferenceResolutionService preferences;
  private final StringRedisTemplate redis;
  private final Json json;
  private final MemoryService memories;

  public RecommendationService(
      PersonalizationStore store,
      Db db,
      CatalogService catalog,
      PreferenceResolutionService preferences,
      StringRedisTemplate redis,
      Json json,
      MemoryService memories) {
    this.store = store;
    this.db = db;
    this.catalog = catalog;
    this.preferences = preferences;
    this.redis = redis;
    this.json = json;
    this.memories = memories;
  }

  public Map<String, Object> recommend(
      long user, Map<String, Object> task, String query, int limit) {
    return recommend(user, task, query, limit, List.of());
  }

  @SuppressWarnings("unchecked")
  public Map<String, Object> recommend(
      long user, Map<String, Object> task, String query, int limit, List<String> memoryIds) {
    if (limit < 1 || limit > 12 || query == null || query.length() > 100)
      throw new ApiException(400, "INVALID_RECOMMENDATION", "推荐参数无效");
    var state = store.state(user, false);
    String scene =
        Objects.toString(task.get("mealPeriod"), BehaviorEventService.mealPeriod(db.now()));
    var constraints = preferences.resolve(user, task);
    var features = features(user, state, scene);
    var remembered =
        bool(state, "personalization_enabled")
            ? memories.resolve(user, memoryIds)
            : List.<Map<String, Object>>of();
    Map<Long, Map<String, Object>> stores = new LinkedHashMap<>();
    for (var row : db.stores()) stores.put(n(row, "id"), row);
    var menu = catalog.menu(null, "");
    List<Map<String, Object>> candidates = new ArrayList<>();
    Map<String, Integer> rejected = new LinkedHashMap<>();
    for (var product : (List<Map<String, Object>>) menu.get("products")) {
      long storeId = n(product, "storeId");
      var shop = stores.get(storeId);
      if (shop == null || !bool(shop, "is_open")) continue;
      String haystack =
          Objects.toString(product.get("name"), "")
              + product.get("tags")
              + product.get("category")
              + s(shop, "category");
      if (!haystack.toLowerCase(Locale.ROOT).contains(query.toLowerCase(Locale.ROOT))) continue;
      for (var sku : (List<Map<String, Object>>) product.get("skus")) {
        if (n(sku, "available") < 1) continue;
        var item =
            map(
                "spiceLevel",
                product.get("spiceLevel"),
                "ingredientsKnown",
                product.get("ingredientsKnown"),
                "ingredients",
                product.get("ingredients"));
        try {
          preferences.validate(
              map("items", List.of(item), "etaMinutes", n(shop, "eta_minutes")), constraints);
        } catch (ApiException mismatch) {
          if (!Set.of("DIETARY_CONFLICT", "ATTRIBUTE_UNKNOWN", "ARRIVAL_NOT_MET")
              .contains(mismatch.code)) throw mismatch;
          rejected.merge(mismatch.code, 1, Integer::sum);
          continue;
        }
        long price = n(sku, "price"), coupon = 0, couponThreshold = 0;
        for (var c : db.coupons(user, storeId))
          if (c.get("user_coupon_id") != null
              && "AVAILABLE".equals(s(c, "state"))
              && time(c, "expires_at").isAfter(db.now())
              && price >= n(c, "threshold_amount")
              && n(c, "discount_amount") > coupon) {
            coupon = n(c, "discount_amount");
            couponThreshold = n(c, "threshold_amount");
          }
        var estimate =
            Pricing.calculate(
                List.of(new Pricing.Line(price, 1)),
                n(shop, "packaging_fee"),
                n(shop, "delivery_fee"),
                n(shop, "discount_threshold"),
                n(shop, "discount_amount"),
                couponThreshold,
                coupon);
        List<Map<String, Object>> reasons = new ArrayList<>();
        double match = 0;
        boolean personalized = bool(state, "personalization_enabled");
        if (personalized)
          for (var feature : features) {
            String key = s(feature, "feature_key"), value = s(feature, "feature_value");
            boolean matches =
                switch (key) {
                  case "CATEGORY" -> value.equals(s(shop, "category"));
                  case "STORE" -> value.equals(Long.toString(storeId));
                  case "SPICE" ->
                      product.get("spiceLevel") != null
                          && value.equals(product.get("spiceLevel").toString());
                  case "PRICE_BAND" ->
                      value.equals(
                          price <= 2000 ? "BUDGET" : price <= 3000 ? "STANDARD" : "PREMIUM");
                  default -> false;
                };
            if (matches) {
              double strength = ((Number) feature.get("score")).doubleValue();
              match = Math.max(match, strength);
              reasons.add(
                  map(
                      "featureId",
                      s(feature, "id"),
                      "key",
                      key,
                      "value",
                      value,
                      "source",
                      s(feature, "source_type"),
                      "evidenceCount",
                      n(feature, "evidence_count")));
            }
          }
        for (var memory : remembered) {
          var data = (Map<String, Object>) memory.get("data");
          String scope = s(data, "scene");
          if (!"ALL".equals(scope) && !scene.equals(scope)) continue;
          boolean relevant =
              "CATEGORY".equals(s(data, "key")) && s(shop, "category").equals(s(data, "value"));
          if ("STORE".equals(s(data, "key")))
            relevant = Long.toString(storeId).equals(s(data, "value"));
          if ("SPICE".equals(s(data, "key")))
            relevant =
                Objects.equals(Objects.toString(product.get("spiceLevel"), null), s(data, "value"));
          if ("SPICE_MAX".equals(s(data, "key")))
            relevant =
                product.get("spiceLevel") instanceof Number level
                    && level.longValue() <= Long.parseLong(s(data, "value"));
          if ("PRICE_BAND".equals(s(data, "key")))
            relevant =
                (price <= 2000 ? "BUDGET" : price <= 3000 ? "STANDARD" : "PREMIUM")
                    .equals(s(data, "value"));
          if ("PRICE_MAX".equals(s(data, "key")))
            relevant = estimate.total() <= Long.parseLong(s(data, "value"));
          if ("SELECTION_EPISODE".equals(s(memory, "kind")))
            relevant = n(data, "storeId") == storeId;
          if (relevant) {
            match = Math.max(match, .9);
            reasons.add(
                map(
                    "memoryId",
                    s(memory, "id"),
                    "key",
                    "REMEMBERED_SELECTION",
                    "value",
                    s(memory, "summary"),
                    "source",
                    "MEMORY",
                    "evidenceCount",
                    1));
          }
        }
        long target = constraints.get("budget") == null ? 3000 : n(constraints, "budget");
        for (var feature : features)
          if ("PRICE_MAX".equals(s(feature, "feature_key"))
              && "EXPLICIT".equals(s(feature, "source_type"))
              && constraints.get("budget") == null
              && personalized) target = Long.parseLong(s(feature, "feature_value"));
        double priceFit = 1d / (1 + estimate.total() / (double) Math.max(1, target));
        double etaFit = 1d / (1 + n(shop, "eta_minutes") / 30d);
        boolean hasProfile = personalized && (!features.isEmpty() || !remembered.isEmpty());
        double score =
            hasProfile
                ? .55 * match + .25 * priceFit + .20 * etaFit
                : .55 * priceFit + .45 * etaFit;
        candidates.add(
            map(
                "productId",
                n(product, "id"),
                "skuId",
                n(sku, "id"),
                "storeId",
                storeId,
                "name",
                s(product, "name"),
                "skuName",
                s(sku, "name"),
                "storeName",
                s(shop, "name"),
                "category",
                s(shop, "category"),
                "price",
                price,
                "estimatedTotal",
                estimate.total(),
                "estimateNote",
                "单份及当前已持有优惠的估价，整单以报价为准",
                "etaMinutes",
                n(shop, "eta_minutes"),
                "etaSimulated",
                true,
                "score",
                score,
                "reasons",
                reasons));
      }
    }
    candidates.sort(
        Comparator.<Map<String, Object>>comparingDouble(
                x -> -((Number) x.get("score")).doubleValue())
            .thenComparingLong(x -> n(x, "skuId")));
    List<Map<String, Object>> selected = new ArrayList<>();
    Map<Long, Integer> perStore = new HashMap<>();
    Map<String, Integer> perCategory = new HashMap<>();
    Set<Long> selectedSkus = new HashSet<>();
    for (var candidate : candidates)
      if (selected.size() < limit
          && perStore.getOrDefault(n(candidate, "storeId"), 0) < 2
          && perCategory.getOrDefault(s(candidate, "category"), 0) < 3) {
        selected.add(candidate);
        selectedSkus.add(n(candidate, "skuId"));
        perStore.merge(n(candidate, "storeId"), 1, Integer::sum);
        perCategory.merge(s(candidate, "category"), 1, Integer::sum);
      }
    for (var candidate : candidates)
      if (selected.size() < limit && selectedSkus.add(n(candidate, "skuId")))
        selected.add(candidate);
    var applied = new LinkedHashSet<String>();
    for (var candidate : selected)
      for (var reason : (List<Map<String, Object>>) candidate.get("reasons"))
        if (reason.get("memoryId") instanceof String memoryId) applied.add(memoryId);
    return map(
        "candidates",
        selected,
        "profileRevision",
        n(state, "control_revision"),
        "projectionRevision",
        n(state, "projection_revision"),
        "rulesVersion",
        "rules-1",
        "constraints",
        constraints,
        "unmetConditions",
        rejected,
        "appliedMemoryIds",
        List.copyOf(applied),
        "effectiveQuery",
        map(
            "query",
            query,
            "mealPeriod",
            scene,
            "memoryHints",
            remembered.stream()
                .filter(m -> applied.contains(s(m, "id")))
                .map(m -> m.get("data"))
                .toList()),
        "coldStart",
        (features.isEmpty() && remembered.isEmpty()) || !bool(state, "personalization_enabled"));
  }

  private List<Map<String, Object>> features(long user, Map<String, Object> state, String scene) {
    String key =
        "chilema:profile:"
            + user
            + ":"
            + n(state, "control_revision")
            + ":"
            + n(state, "projection_revision")
            + ":"
            + scene;
    try {
      String cached = redis.opsForValue().get(key);
      if (cached != null) {
        @SuppressWarnings("unchecked")
        var rows = (List<Map<String, Object>>) json.read(cached).get("features");
        return rows;
      }
    } catch (org.springframework.dao.DataAccessException unavailable) {
    }
    Map<String, Map<String, Object>> unique = new LinkedHashMap<>();
    for (var feature : store.features(user)) {
      if (!"ALL".equals(s(feature, "scene")) && !scene.equals(s(feature, "scene"))) continue;
      if (store.suppressed(
          user,
          "FEATURE",
          s(feature, "feature_key"),
          s(feature, "feature_value"),
          scene,
          Long.MAX_VALUE)) continue;
      String group = s(feature, "feature_key") + ":" + s(feature, "feature_value");
      var previous = unique.get(group);
      if (previous == null
          || "EXPLICIT".equals(s(feature, "source_type"))
          || (!"EXPLICIT".equals(s(previous, "source_type")) && scene.equals(s(feature, "scene"))))
        unique.put(group, feature);
    }
    // Store only scalar ranking inputs; never serialize JDBC timestamps or private evidence.
    var rows =
        unique.values().stream()
            .map(
                f ->
                    map(
                        "id",
                        s(f, "id"),
                        "feature_key",
                        s(f, "feature_key"),
                        "feature_value",
                        s(f, "feature_value"),
                        "source_type",
                        s(f, "source_type"),
                        "score",
                        f.get("score"),
                        "evidence_count",
                        n(f, "evidence_count")))
            .toList();
    try {
      redis.opsForValue().set(key, json.write(map("features", rows)), Duration.ofSeconds(30));
    } catch (org.springframework.dao.DataAccessException unavailable) {
    }
    return rows;
  }
}
