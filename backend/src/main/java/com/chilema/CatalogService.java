package com.chilema;

import static com.chilema.Data.*;

import java.time.Duration;
import java.util.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

@Service
public class CatalogService {
  private final Db db;
  private final Json json;
  private final StringRedisTemplate redis;
  private final RedisLease lease;

  public CatalogService(Db db, Json json, StringRedisTemplate redis, RedisLease lease) {
    this.db = db;
    this.json = json;
    this.redis = redis;
    this.lease = lease;
  }

  public List<Map<String, Object>> stores() {
    var sales = salesById(db.storeSales(), "store_id");
    return db.stores().stream().map(row -> {
      var view = storeView(row);
      view.put("monthlySales", sales.getOrDefault(n(row, "id"), 0L));
      return view;
    }).toList();
  }

  private Map<Long, Long> salesById(List<Map<String,Object>> rows, String key) {
    var result = new HashMap<Long, Long>();
    for (var row : rows) result.put(n(row, key), n(row, "sales"));
    return result;
  }

  public Map<String, Object> storeView(Map<String, Object> row) {
    return map(
        "id",
        n(row, "id"),
        "name",
        s(row, "name"),
        "category",
        s(row, "category"),
        "description",
        s(row, "description"),
        "image",
        s(row, "image"),
        "open",
        bool(row, "is_open"),
        "autoAccept",
        bool(row, "auto_accept"),
        "deliveryFee",
        n(row, "delivery_fee"),
        "packagingFee",
        n(row, "packaging_fee"),
        "minSpend",
        n(row, "min_spend"),
        "discountThreshold",
        n(row, "discount_threshold"),
        "discountAmount",
        n(row, "discount_amount"),
        "etaMinutes",
        n(row, "eta_minutes"),
        "fulfillmentMode",
        s(row, "fulfillment_mode"));
  }

  private static final String MENU_CACHE_PREFIX = "chilema:menu:v4:";

  public void evictMenu(long storeId) {
    try {
      redis.delete(
          List.of(
              MENU_CACHE_PREFIX + storeId,
              MENU_CACHE_PREFIX + storeId + ":lock",
              MENU_CACHE_PREFIX + "all",
              MENU_CACHE_PREFIX + "all:lock"));
    } catch (org.springframework.dao.DataAccessException ignored) {
      /* Cache eviction is best-effort; transactions never fail because Redis is unavailable. */
    }
  }

  public Map<String, Object> menu(Long storeId, String search) {
    if (storeId != null && db.store(storeId) == null)
      throw new ApiException(404, "STORE_NOT_FOUND", "店铺不存在");
    String key = MENU_CACHE_PREFIX + (storeId == null ? "all" : storeId);
    if (!search.isBlank()) return loadMenu(storeId, search);
    String token = id();
    boolean locked = false;
    try {
      String cached = redis.opsForValue().get(key);
      if (cached != null) return json.read(cached);
      locked = lease.acquire(key + ":lock", token, Duration.ofSeconds(3));
    } catch (org.springframework.dao.DataAccessException ignored) {
      /* Cache is optional; transactions always use MySQL. */
    }
    Map<String, Object> result = loadMenu(storeId, search);
    if (locked)
      try {
        // Publish only while still holding the lease; an expired builder cannot overwrite a newer
        // cache.
        lease.publish(key + ":lock", token, key, json.write(result), 30);
      } catch (org.springframework.dao.DataAccessException ignored) {
      }
    return result;
  }

  private Map<String, Object> loadMenu(Long storeId, String search) {
    Map<Long, Map<String, Object>> products = new LinkedHashMap<>();
    var sales = salesById(db.productSales(storeId), "product_id");
    for (var row : db.menu(storeId, search)) {
      long pid = n(row, "product_id");
      var product =
          products.computeIfAbsent(
              pid,
              k ->
                  map(
                      "id",
                      pid,
                      "storeId",
                      n(row, "store_id"),
                      "name",
                      s(row, "product_name"),
                      "description",
                      s(row, "description"),
                      "category",
                      s(row, "category"),
                      "tags",
                      Arrays.stream(s(row, "tags").split(","))
                          .map(String::trim)
                          .filter(t -> !t.isEmpty())
                          .toList(),
                      "image",
                      s(row, "image"),
                      "monthlySales", sales.getOrDefault(pid, 0L),
                      "specGroups",
                      ProductSpecifications.groups(json, row.get("spec_groups")),
                      "specVersion",
                      n(row, "spec_version"),
                      "ingredientsKnown",
                      bool(row, "ingredients_known"),
                      "ingredients",
                      json.read(
                              "{\"items\":" + Objects.toString(row.get("ingredients"), "[]") + "}")
                          .get("items"),
                      "attributesVersion",
                      n(row, "attributes_version"),
                      "skus",
                      new ArrayList<Map<String, Object>>()));
      @SuppressWarnings("unchecked")
      var skus = (List<Map<String, Object>>) product.get("skus");
      skus.add(
          map(
              "id",
              n(row, "sku_id"),
              "name",
              s(row, "sku_name"),
              "specValues",
              ProductSpecifications.values(json, row.get("spec_values")),
              "price",
              n(row, "price"),
              "available",
              n(row, "available")));
    }
    return map(
        "store",
        storeId == null ? null : storeView(db.store(storeId)),
        "products",
        new ArrayList<>(products.values()),
        "source",
        "SIMULATED_CATALOG");
  }
}
