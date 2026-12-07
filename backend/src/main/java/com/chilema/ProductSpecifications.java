package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.*;

/** Merchant-owned choices resolve to existing SKU identities; labels have no numeric semantics. */
@Service
public class ProductSpecifications {
  public static final List<String> TYPES = List.of("PORTION", "SWEETNESS", "SPICE", "ICE");

  public record Option(@NotNull UUID id, @NotBlank @Size(max = 24) String label) {}

  public record Group(
      @NotBlank String type, @NotEmpty @Size(max = 8) List<@Valid Option> options) {}

  public record Variant(
      Long skuId,
      @NotNull Map<String, String> values,
      @Min(1) @Max(1000000) long price,
      @Min(0) @Max(99999) int onHand,
      boolean enabled,
      @Min(0) Integer expectedOnHand,
      @Min(1) Long skuVersion) {}

  public record Update(
      @Min(0) long version,
      @NotEmpty @Size(max = 4) List<@Valid Group> groups,
      @NotEmpty @Size(max = 100) List<@Valid Variant> variants) {}

  private final Db db;
  private final JdbcTemplate jdbc;
  private final Json json;
  private final CatalogService catalog;

  public ProductSpecifications(Db db, JdbcTemplate jdbc, Json json, CatalogService catalog) {
    this.db = db;
    this.jdbc = jdbc;
    this.json = json;
    this.catalog = catalog;
  }

  @SuppressWarnings("unchecked")
  static List<Map<String, Object>> groups(Json json, Object raw) {
    if (raw == null) return List.of();
    return (List<Map<String, Object>>) json.read("{\"v\":" + raw + "}").get("v");
  }

  @SuppressWarnings("unchecked")
  static Map<String, String> values(Json json, Object raw) {
    if (raw == null) return Map.of();
    return (Map<String, String>) json.read("{\"v\":" + raw + "}").get("v");
  }

  static String key(Map<String, String> values) {
    return hash(new TreeMap<>(values).toString());
  }

  static String name(List<Group> groups, Map<String, String> values) {
    return String.join(
        " · ",
        groups.stream()
            .map(
                g ->
                    g.options().stream()
                        .filter(o -> o.id().toString().equals(values.get(g.type())))
                        .findFirst()
                        .orElseThrow()
                        .label()
                        .trim())
            .toList());
  }

  static void validateSelection(List<Map<String, Object>> groups, Map<String, String> values) {
    require(groups.size() == values.size(), "SPECIFICATION_CHANGED", "规格配置已变化，请重新选择");
    for (var group : groups) {
      Object raw = group.get("options");
      require(raw instanceof List<?>, "SPECIFICATION_CHANGED", "规格配置已变化，请重新选择");
      boolean exists =
          ((List<?>) raw)
              .stream()
                  .anyMatch(
                      o ->
                          o instanceof Map<?, ?> m
                              && Objects.equals(m.get("id"), values.get(s(group, "type"))));
      require(exists, "SPECIFICATION_CHANGED", "该规格选项已停用，请重新选择");
    }
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> update(long user, long storeId, long productId, Update input) {
    if (!db.merchantStoreIds(user).contains(storeId))
      throw new ApiException(403, "STORE_FORBIDDEN", "只能管理自己的店铺");
    var product = db.lockProduct(productId);
    if (product == null || n(product, "store_id") != storeId)
      throw new ApiException(404, "PRODUCT_NOT_FOUND", "本店不存在该菜品");
    if (n(product, "spec_version") != input.version())
      throw new ApiException(409, "SPECIFICATION_CHANGED", "规格已在其他页面更新，请重新读取后配置");
    var normalized = new ArrayList<Group>();
    var types = new HashSet<String>();
    var ids = new HashSet<UUID>();
    int count = 1;
    for (var g : input.groups()) {
      require(
          TYPES.contains(g.type()) && types.add(g.type()), "INVALID_SPECIFICATION", "规格分类重复或不受支持");
      var labels = new HashSet<String>();
      var options = new ArrayList<Option>();
      for (var o : g.options()) {
        require(
            ids.add(o.id()) && labels.add(o.label().trim()), "INVALID_SPECIFICATION", "选项编号或名称重复");
        options.add(new Option(o.id(), o.label().trim()));
      }
      count *= options.size();
      normalized.add(new Group(g.type(), options));
    }
    require(count <= 100, "TOO_MANY_VARIANTS", "组合超过100种，请减少选项后再发布");
    normalized.sort(Comparator.comparingInt(g -> TYPES.indexOf(g.type())));
    var normalizedJson = json.write(normalized);
    var definitions = groups(json, normalizedJson);
    var keys = new HashSet<String>();
    var assignments = new HashSet<Long>();
    for (var v : input.variants()) {
      validateSelection(definitions, v.values());
      require(keys.add(key(v.values())), "DUPLICATE_VARIANT", "同一组合只能配置一次");
      require(
          name(normalized, v.values()).length() <= 64, "INVALID_SPECIFICATION", "组合名称过长，请缩短选项名称");
      if (v.skuId() != null)
        require(assignments.add(v.skuId()), "DUPLICATE_VARIANT", "同一原规格不能用于多个组合");
    }
    db.lockSeed();
    var existing =
        jdbc.queryForList(
            "SELECT s.*,i.on_hand,i.reserved FROM skus s JOIN inventory i ON i.sku_id=s.id WHERE"
                + " s.product_id=? ORDER BY s.id FOR UPDATE",
            productId);
    Map<Long, Map<String, Object>> byId = new HashMap<>();
    Map<String, Map<String, Object>> byKey = new HashMap<>();
    for (var row : existing) {
      byId.put(n(row, "id"), row);
      if (row.get("combination_key") != null) byKey.put(s(row, "combination_key"), row);
    }
    var retained = new HashSet<Long>();
    var result = new ArrayList<Map<String, Object>>();
    for (var v : input.variants()) {
      String combination = key(v.values());
      var row = byKey.get(combination);
      if (v.skuId() != null) {
        var target = byId.get(v.skuId());
        require(target != null, "INVALID_VARIANT", "原规格不属于该商品");
        require(
            (row == null || n(row, "id") == v.skuId())
                && (target.get("combination_key") == null
                    || combination.equals(s(target, "combination_key"))),
            "INVALID_VARIANT",
            "已有规格不能被重新分配给其他组合");
        row = target;
      }
      long sku;
      String label = name(normalized, v.values());
      if (row == null) {
        sku = db.nextSkuId();
        db.insertSku(sku, productId, label, v.price());
        db.insertInventory(sku, v.onHand());
      } else {
        sku = n(row, "id");
        require(
            v.expectedOnHand() != null && v.skuVersion() != null,
            "INVALID_VARIANT",
            "请重新读取原规格的价格和库存");
        if (n(row, "version") != v.skuVersion())
          throw new ApiException(409, "SPECIFICATION_CHANGED", "规格价格已更新，请重新读取后配置");
        // Regenerating names/options must never replenish units sold while the editor was open.
        if (v.onHand() != v.expectedOnHand()) {
          if (n(row, "on_hand") != v.expectedOnHand())
            throw new ApiException(409, "INVENTORY_CHANGED", "库存已变化，请重新读取后调整");
          if (db.setInventoryOnHand(sku, v.onHand()) != 1)
            throw new ApiException(409, "INVENTORY_BELOW_RESERVED", "总库存不能低于已预占数量，请重新读取库存");
        }
      }
      jdbc.update(
          "UPDATE skus SET"
              + " name=?,price=?,spec_values=?,combination_key=?,sellable=?,version=version+1 WHERE"
              + " id=?",
          label,
          v.price(),
          json.write(new TreeMap<>(v.values())),
          combination,
          v.enabled(),
          sku);
      retained.add(sku);
      result.add(map("id", sku, "name", label, "values", v.values(), "enabled", v.enabled()));
    }
    for (var row : existing)
      if (!retained.contains(n(row, "id")) && bool(row, "sellable"))
        jdbc.update("UPDATE skus SET sellable=FALSE,version=version+1 WHERE id=?", n(row, "id"));
    jdbc.update(
        "UPDATE products SET"
            + " spec_groups=?,spec_version=spec_version+1,attributes_version=attributes_version+1"
            + " WHERE id=?",
        normalizedJson,
        productId);
    db.insertMerchantAudit(
        user,
        storeId,
        "CONFIGURE_SPECIFICATIONS",
        "PRODUCT",
        String.valueOf(productId),
        "更新商品规格组合（" + result.size() + "个SKU），库存按组合维护");
    TransactionSynchronizationManager.registerSynchronization(
        new TransactionSynchronization() {
          @Override
          public void afterCommit() {
            catalog.evictMenu(storeId);
          }
        });
    return map("version", input.version() + 1, "groups", normalized, "skus", result);
  }
}
