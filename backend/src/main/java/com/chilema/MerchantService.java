package com.chilema;

import static com.chilema.ApiException.require;
import static com.chilema.Data.*;

import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
public class MerchantService implements CatalogManagement {
  private final Db db;
  private final CatalogService catalog;
  private final OrderService orders;
  private final Json json;

  public MerchantService(
      Db db,
      CatalogService catalog,
      OrderService orders,
      Json json) {
    this.db = db;
    this.catalog = catalog;
    this.orders = orders;
    this.json = json;
  }

  private static final ZoneId STORE_ZONE = ZoneId.of("Asia/Shanghai");
  private static final DateTimeFormatter DAY_KEY_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd");
  private static final DateTimeFormatter DAY_LABEL_FMT = DateTimeFormatter.ofPattern("MM-dd");

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Map<String, Object> analytics(long userId, long storeId, int days) {
    requireOwnedStore(userId, storeId);
    LocalDate today = LocalDate.now(STORE_ZONE);
    LocalDate startDate = today.minusDays(days - 1L);
    LocalDateTime sinceUtc =
        startDate.atStartOfDay(STORE_ZONE).withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime();
    LocalDateTime todayStartUtc =
        today.atStartOfDay(STORE_ZONE).withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime();

    Map<String, Map<String, Object>> byDay = new HashMap<>();
    for (var row : db.storeDailyTrend(storeId, sinceUtc)) {
      byDay.put(s(row, "day_key"), row);
    }
    List<Map<String, Object>> dailyTrend = new ArrayList<>();
    for (int i = 0; i < days; i++) {
      LocalDate d = startDate.plusDays(i);
      String key = d.format(DAY_KEY_FMT);
      var row = byDay.get(key);
      dailyTrend.add(
          map(
              "date",
              d.format(DAY_LABEL_FMT),
              "fullDate",
              key,
              "paidOrders",
              row == null ? 0L : n(row, "paid_orders"),
              "paidRevenue",
              row == null ? 0L : n(row, "paid_revenue")));
    }

    var breakdown = db.storeStatusBreakdown(storeId, todayStartUtc);
    List<Map<String, Object>> topProducts = new ArrayList<>();
    for (var row : db.storeTopProducts(storeId)) {
      long avail = n(row, "total_available");
      topProducts.add(
          map(
              "id",
              n(row, "id"),
              "name",
              s(row, "name"),
              "image",
              s(row, "image"),
              "category",
              s(row, "category"),
              "minPrice",
              n(row, "min_price"),
              "totalAvailable",
              avail,
              "sales30d",
              n(row, "sales_30d"),
              "lowStock",
              avail <= 5));
    }

    return map(
        "days",
        days,
        "dailyTrend",
        dailyTrend,
        "topProducts",
        topProducts,
        "statusBreakdown",
        map(
            "pendingAccept",
            breakdown == null ? 0L : n(breakdown, "pending_accept"),
            "preparing",
            breakdown == null ? 0L : n(breakdown, "preparing"),
            "readyForPickup",
            breakdown == null ? 0L : n(breakdown, "ready_for_pickup"),
            "delivering",
            breakdown == null ? 0L : n(breakdown, "delivering"),
            "openIssues",
            breakdown == null ? 0L : n(breakdown, "open_issues"),
            "todayOrders",
            breakdown == null ? 0L : n(breakdown, "today_orders"),
            "todayRevenue",
            breakdown == null ? 0L : n(breakdown, "today_revenue")));
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public List<Map<String, Object>> stores(long userId) {
    List<Map<String, Object>> result = new ArrayList<>();
    for (var row : db.merchantStores(userId)) {
      long storeId = n(row, "id");
      var stats = db.storeOrderStats(storeId);
      var view = new LinkedHashMap<>(catalog.storeView(row));
      view.put("version", n(row, "version"));
      view.put("deliveryMode", s(row, "delivery_mode"));
      view.put("pickupPoint", row.get("pickup_point"));
      view.put(
          "stats",
          map(
              "pendingAccept",
              n(stats, "pending_accept"),
              "inProgress",
              n(stats, "in_progress"),
              "paidOrders",
              n(stats, "paid_orders"),
              "paidRevenue",
              n(stats, "paid_revenue")));
      result.add(view);
    }
    return result;
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Map<String, Object> catalog(long userId, long storeId) {
    requireOwnedStore(userId, storeId);
    var store = db.store(storeId);
    if (store == null) throw new ApiException(404, "STORE_NOT_FOUND", "店铺不存在");
    Map<Long, Map<String, Object>> products = new LinkedHashMap<>();
    for (var row : db.merchantCatalog(storeId)) {
      long productId = n(row, "product_id");
      var product =
          products.computeIfAbsent(
              productId,
              k ->
                  map(
                      "id",
                      productId,
                      "storeId",
                      n(row, "store_id"),
                      "name",
                      s(row, "product_name"),
                      "description",
                      s(row, "description"),
                      "category",
                      s(row, "category"),
                      "tags",
                      parseTags(s(row, "tags")),
                      "image",
                      s(row, "image"),
                      "active",
                      bool(row, "active"),
                      "specGroups",
                      ProductSpecifications.groups(json, row.get("spec_groups")),
                      "specVersion",
                      n(row, "spec_version"),
                      "ingredientsKnown",
                      bool(row, "ingredients_known"),
                      "ingredients",
                      parseIngredients(row.get("ingredients")),
                      "attributesVersion",
                      row.get("attributes_version") == null ? 1L : n(row, "attributes_version"),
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
              "enabled",
              row.get("sellable") == null || bool(row, "sellable"),
              "price",
              n(row, "price"),
              "version",
              n(row, "version"),
              "onHand",
              n(row, "on_hand"),
              "reserved",
              n(row, "reserved"),
              "available",
              n(row, "available")));
    }
    var storeView = new LinkedHashMap<>(catalog.storeView(store));
    storeView.put("version", n(store, "version"));
    return map("store", storeView, "products", new ArrayList<>(products.values()));
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> updateStore(
      long userId, long storeId, MerchantRequests.UpdateStore request) {
    requireOwnedStore(userId, storeId);
    if (request.discountAmount() > 0 && request.discountThreshold() <= 0)
      throw new ApiException(400, "INVALID_DISCOUNT", "设置满减优惠时门槛必须大于 0");
    if (request.discountAmount() > request.discountThreshold())
      throw new ApiException(400, "INVALID_DISCOUNT", "满减优惠金额不能大于满减门槛");
    var before = db.lockStore(storeId);
    if (before == null) throw new ApiException(404, "STORE_NOT_FOUND", "店铺不存在");
    if (request.open() && !bool(before, "is_open") && db.availableStoreSkus(storeId) == 0)
      throw new ApiException(409, "STORE_NOT_READY", "请先添加至少一款上架且有库存的餐品，再开启营业");
    if (!"MERCHANT".equals(request.fulfillmentMode()))
      throw new ApiException(400, "INVALID_FULFILLMENT_MODE", "门店订单由商家接单");
    boolean autoAccept =
        request.autoAccept() != null ? request.autoAccept() : bool(before, "auto_accept");
    db.updateStore(
        map(
            "id",
            storeId,
            "name",
            request.name().trim(),
            "image",
            request.image(),
            "category",
            request.category().trim(),
            "description",
            request.description().trim(),
            "open",
            request.open(),
            "autoAccept",
            autoAccept,
            "deliveryFee",
            request.deliveryFee(),
            "packagingFee",
            request.packagingFee(),
            "minSpend",
            request.minSpend(),
            "discountThreshold",
            request.discountThreshold(),
            "discountAmount",
            request.discountAmount(),
            "etaMinutes",
            request.etaMinutes()));
    db.insertMerchantAudit(
        userId,
        storeId,
        "UPDATE_STORE",
        "STORE",
        String.valueOf(storeId),
        String.format(
            "更新店铺设置：营业=%s，自动接单=%s，配送=%s，包装=%s，起送=%s",
            request.open() ? "营业中" : "休息中",
            autoAccept ? "开启" : "关闭",
            formatFen(request.deliveryFee()),
            formatFen(request.packagingFee()),
            formatFen(request.minSpend())));
    evictAfterCommit(storeId);
    var updated = db.store(storeId);
    var view = new LinkedHashMap<>(catalog.storeView(updated));
    view.put("version", n(updated, "version"));
    return view;
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> createProduct(
      long userId, long storeId, MerchantRequests.CreateProduct request) {
    requireOwnedStore(userId, storeId);
    if (db.store(storeId) == null) throw new ApiException(404, "STORE_NOT_FOUND", "店铺不存在");
    db.lockSeed();
    long productId = db.nextProductId();
    long skuId = db.nextSkuId();
    String tags = normalizeTags(request.tags());
    var declared = normalizeDeclaredIngredients(request.ingredientsKnown(), request.ingredients());
    db.insertProduct(
        map(
            "id",
            productId,
            "storeId",
            storeId,
            "name",
            request.name().trim(),
            "description",
            request.description().trim(),
            "category",
            request.category().trim(),
            "tags",
            tags,
            "image",
            request.image(),
            "active",
            request.active(),
            "spiceLevel",
            null,
            "ingredients",
            declared.jsonValue(),
            "ingredientsKnown",
            declared.known()));
    db.insertSku(skuId, productId, request.skuName().trim(), request.price());
    db.insertInventory(skuId, request.onHand());
    db.insertMerchantAudit(
        userId,
        storeId,
        "CREATE_PRODUCT",
        "PRODUCT",
        String.valueOf(productId),
        String.format(
            "新增菜品「%s」及规格「%s」（%s，库存%d%s）",
            request.name().trim(),
            request.skuName().trim(),
            formatFen(request.price()),
            request.onHand(),
            formatDietarySuffix(declared.known(), declared.items())));
    evictAfterCommit(storeId);
    return map(
        "id",
        productId,
        "storeId",
        storeId,
        "name",
        request.name().trim(),
        "description",
        request.description().trim(),
        "category",
        request.category().trim(),
        "tags",
        parseTags(tags),
        "image",
        request.image(),
        "active",
        request.active(),
        "ingredientsKnown",
        declared.known(),
        "ingredients",
        declared.items(),
        "attributesVersion",
        1L,
        "skus",
        List.of(
            map(
                "id",
                skuId,
                "name",
                request.skuName().trim(),
                "price",
                request.price(),
                "version",
                1L,
                "onHand",
                request.onHand(),
                "reserved",
                0,
                "available",
                request.onHand())));
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> updateProduct(
      long userId, long storeId, long productId, MerchantRequests.UpdateProduct request) {
    requireOwnedStore(userId, storeId);
    var product = db.lockProduct(productId);
    if (product == null || n(product, "store_id") != storeId)
      throw new ApiException(404, "PRODUCT_NOT_FOUND", "本店不存在该菜品");
    String tags = normalizeTags(request.tags());
    boolean prevKnown = bool(product, "ingredients_known");
    List<String> prevIngredients = parseIngredients(product.get("ingredients"));
    long prevAttrVersion =
        product.get("attributes_version") == null ? 1L : n(product, "attributes_version");
    var declared = normalizeDeclaredIngredients(request.ingredientsKnown(), request.ingredients());
    boolean attrsChanged =
        prevKnown != declared.known() || !prevIngredients.equals(declared.items());
    int attributesBump = attrsChanged ? 1 : 0;
    db.updateProduct(
        map(
            "id",
            productId,
            "storeId",
            storeId,
            "name",
            request.name().trim(),
            "description",
            request.description().trim(),
            "category",
            request.category().trim(),
            "tags",
            tags,
            "image",
            request.image(),
            "active",
            request.active(),
            "spiceLevel",
            null,
            "ingredients",
            declared.jsonValue(),
            "ingredientsKnown",
            declared.known(),
            "attributesBump",
            attributesBump));
    db.insertMerchantAudit(
        userId,
        storeId,
        "UPDATE_PRODUCT",
        "PRODUCT",
        String.valueOf(productId),
        String.format(
            "更新菜品「%s」（状态=%s%s）",
            request.name().trim(),
            request.active() ? "上架" : "下架",
            attrsChanged ? formatDietarySuffix(declared.known(), declared.items()) : ""));
    evictAfterCommit(storeId);
    return map(
        "id",
        productId,
        "storeId",
        storeId,
        "name",
        request.name().trim(),
        "description",
        request.description().trim(),
        "category",
        request.category().trim(),
        "tags",
        parseTags(tags),
        "image",
        request.image(),
        "active",
        request.active(),
        "ingredientsKnown",
        declared.known(),
        "ingredients",
        declared.items(),
        "attributesVersion",
        prevAttrVersion + attributesBump);
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> createSku(
      long userId, long storeId, long productId, MerchantRequests.CreateSku request) {
    requireOwnedStore(userId, storeId);
    var product = db.lockProduct(productId);
    if (product == null || n(product, "store_id") != storeId)
      throw new ApiException(404, "PRODUCT_NOT_FOUND", "本店不存在该菜品");
    if (!ProductSpecifications.groups(json, product.get("spec_groups")).isEmpty())
      throw new ApiException(409, "MANAGED_SPECIFICATIONS", "请在规格配置中新增组合");
    db.lockSeed();
    long skuId = db.nextSkuId();
    db.insertSku(skuId, productId, request.name().trim(), request.price());
    db.insertInventory(skuId, request.onHand());
    db.insertMerchantAudit(
        userId,
        storeId,
        "CREATE_SKU",
        "SKU",
        String.valueOf(skuId),
        String.format(
            "为菜品「%s」新增规格「%s」（%s，库存%d）",
            s(product, "name"),
            request.name().trim(),
            formatFen(request.price()),
            request.onHand()));
    evictAfterCommit(storeId);
    return map(
        "id",
        skuId,
        "productId",
        productId,
        "name",
        request.name().trim(),
        "price",
        request.price(),
        "version",
        1L,
        "onHand",
        request.onHand(),
        "reserved",
        0,
        "available",
        request.onHand());
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> updateSku(
      long userId, long storeId, long skuId, MerchantRequests.UpdateSku request) {
    requireOwnedStore(userId, storeId);
    var sku = db.lockSku(skuId);
    if (sku == null || n(sku, "store_id") != storeId)
      throw new ApiException(404, "SKU_NOT_FOUND", "本店不存在该规格");
    if (sku.get("combination_key") != null && !request.name().trim().equals(s(sku, "sku_name")))
      throw new ApiException(409, "MANAGED_SPECIFICATIONS", "请在规格配置中修改组合选项名称");
    db.updateSku(skuId, request.name().trim(), request.price());
    db.insertMerchantAudit(
        userId,
        storeId,
        "UPDATE_SKU",
        "SKU",
        String.valueOf(skuId),
        String.format(
            "更新规格「%s / %s」：价格 %s → %s",
            s(sku, "product_name"),
            request.name().trim(),
            formatFen(n(sku, "price")),
            formatFen(request.price())));
    evictAfterCommit(storeId);
    var refreshed = db.lockSku(skuId);
    return map(
        "id",
        skuId,
        "productId",
        n(refreshed, "product_id"),
        "name",
        s(refreshed, "sku_name"),
        "price",
        n(refreshed, "price"),
        "version",
        n(refreshed, "version"),
        "onHand",
        n(refreshed, "on_hand"),
        "reserved",
        n(refreshed, "reserved"),
        "available",
        n(refreshed, "available"));
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> adjustInventory(
      long userId, long storeId, long skuId, MerchantRequests.AdjustInventory request) {
    requireOwnedStore(userId, storeId);
    var sku = db.lockSku(skuId);
    if (sku == null || n(sku, "store_id") != storeId)
      throw new ApiException(404, "SKU_NOT_FOUND", "本店不存在该规格");
    long reserved = n(sku, "reserved");
    long beforeOnHand = n(sku, "on_hand");
    require(
        db.setInventoryOnHand(skuId, request.onHand()) == 1,
        "INVENTORY_BELOW_RESERVED",
        "总库存不能低于当前已预占数量（" + reserved + " 份）");
    db.insertMerchantAudit(
        userId,
        storeId,
        "ADJUST_INVENTORY",
        "SKU",
        String.valueOf(skuId),
        String.format(
            "调整「%s / %s」总库存：%d → %d（已预占 %d）",
            s(sku, "product_name"), s(sku, "sku_name"), beforeOnHand, request.onHand(), reserved));
    evictAfterCommit(storeId);
    var refreshed = db.lockSku(skuId);
    return map(
        "skuId",
        skuId,
        "onHand",
        n(refreshed, "on_hand"),
        "reserved",
        n(refreshed, "reserved"),
        "available",
        n(refreshed, "available"));
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public List<Map<String, Object>> orders(long userId, long storeId, String status) {
    requireOwnedStore(userId, storeId);
    String filter = status == null || status.isBlank() ? "ALL" : status.toUpperCase(Locale.ROOT);
    return db.storeOrders(storeId, filter).stream()
        .map(
            row -> {
              var view = orders.view(row);
              view.put("deliveryTaskId", row.get("task_id"));
              view.put("deliveryIssue", row.get("issue_note"));
              return view;
            })
        .toList();
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> acceptOrder(long userId, long storeId, String orderId) {
    return advanceMerchantOrder(userId, storeId, orderId, MerchantStep.ACCEPT);
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> prepareOrder(long userId, long storeId, String orderId) {
    return advanceMerchantOrder(userId, storeId, orderId, MerchantStep.PREPARE);
  }

  @Transactional(rollbackFor = Exception.class)
  public Map<String, Object> dispatchOrder(long userId, long storeId, String orderId) {
    return advanceMerchantOrder(userId, storeId, orderId, MerchantStep.DISPATCH);
  }

  private enum MerchantStep {
    ACCEPT("NOT_STARTED", "ACCEPTED", "商家已接单，准备制作餐品"),
    PREPARE("ACCEPTED", "PREPARING", "商家正在制作你的餐品"),
    DISPATCH("PREPARING", "READY_FOR_PICKUP", "门店已出餐，等待骑手领取");

    final String before, after, description;

    MerchantStep(String before, String after, String description) {
      this.before = before;
      this.after = after;
      this.description = description;
    }
  }

  private Map<String, Object> advanceMerchantOrder(
      long userId, long storeId, String orderId, MerchantStep step) {
    requireOwnedStore(userId, storeId);
    var order = db.lockOrder(orderId);
    if (order == null || n(order, "store_id") != storeId)
      throw new ApiException(404, "ORDER_NOT_FOUND", "本店不存在该订单");
    require("RIDER".equals(order.get("delivery_mode")), "NOT_RIDER_ORDER", "该订单由平台合作运力配送");
    require("PAID".equals(order.get("payment_state")), "FULFILLMENT_CONFLICT", "订单当前不可处理");
    String current = s(order, "fulfillment_state");
    if (step.after.equals(current)
        || (step == MerchantStep.DISPATCH && Set.of("DELIVERING", "COMPLETED").contains(current)))
      return orders.view(db.orderById(orderId));
    require(step.before.equals(current), "FULFILLMENT_CONFLICT", "订单状态已经变化");
    db.fulfillment(orderId, step.after, -1);
    if (step == MerchantStep.DISPATCH) {
      String task = id();
      db.createDeliveryTask(task, orderId);
      db.deliveryEvent(task, 1, userId, "DISPATCH", null, "OPEN", null);
    }
    db.historyEvent(orderId, step.after, step.description);
    orders.event(orderId, "order.status_changed");
    db.insertMerchantAudit(
        userId,
        storeId,
        "ORDER_" + step.name(),
        "ORDER",
        orderId,
        "订单 " + orderId.substring(0, Math.min(8, orderId.length())) + "：" + step.description);
    return orders.view(db.orderById(orderId));
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public List<Map<String, Object>> auditLogs(long userId, long storeId) {
    requireOwnedStore(userId, storeId);
    return db.merchantAuditLogs(storeId).stream()
        .map(
            row ->
                map(
                    "id",
                    n(row, "id"),
                    "username",
                    s(row, "username"),
                    "displayName",
                    s(row, "display_name"),
                    "action",
                    s(row, "action"),
                    "targetType",
                    s(row, "target_type"),
                    "targetId",
                    s(row, "target_id"),
                    "summary",
                    s(row, "summary"),
                    "createdAt",
                    iso(row, "created_at")))
        .toList();
  }

  private void requireOwnedStore(long userId, long storeId) {
    if (db.ownsStore(userId, storeId) <= 0)
      throw new ApiException(403, "STORE_FORBIDDEN", "当前商家账号无权操作该店铺");
  }

  private static String normalizeTags(String raw) {
    if (raw == null || raw.isBlank()) return "";
    return Arrays.stream(raw.replace('，', ',').split(","))
        .map(String::trim)
        .filter(s -> !s.isEmpty())
        .distinct()
        .collect(Collectors.joining(","));
  }

  private static List<String> parseTags(String raw) {
    if (raw == null || raw.isBlank()) return List.of();
    return Arrays.stream(raw.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
  }

  private record DeclaredIngredients(boolean known, List<String> items, String jsonValue) {}

  private DeclaredIngredients normalizeDeclaredIngredients(
      Boolean knownFlag, List<String> rawIngredients) {
    List<String> cleaned =
        rawIngredients == null
            ? List.of()
            : rawIngredients.stream()
                .filter(Objects::nonNull)
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .distinct()
                .toList();
    if (Boolean.FALSE.equals(knownFlag)) {
      return new DeclaredIngredients(false, List.of(), null);
    }
    if (Boolean.TRUE.equals(knownFlag) && cleaned.isEmpty()) {
      throw new ApiException(400, "INVALID_INGREDIENTS", "已声明配料时请至少填写一项食材");
    }
    boolean known = !cleaned.isEmpty();
    return new DeclaredIngredients(known, cleaned, known ? json.write(cleaned) : null);
  }

  private List<String> parseIngredients(Object raw) {
    if (raw == null) return List.of();
    if (raw instanceof List<?> list) {
      return list.stream()
          .map(Object::toString)
          .map(String::trim)
          .filter(s -> !s.isEmpty())
          .toList();
    }
    String text = raw.toString().trim();
    if (text.isEmpty()) return List.of();
    @SuppressWarnings("unchecked")
    var parsed = (List<Object>) json.read("{\"items\":" + text + "}").get("items");
    if (parsed == null) return List.of();
    return parsed.stream()
        .map(Object::toString)
        .map(String::trim)
        .filter(s -> !s.isEmpty())
        .toList();
  }

  private static String formatDietarySuffix(boolean known, List<String> ingredients) {
    String ingText = known ? "配料=" + String.join("、", ingredients) : "配料未声明";
    return "，" + ingText;
  }

  private static String formatFen(long fen) {
    return fen % 100 == 0 ? "¥" + (fen / 100) : String.format(Locale.ROOT, "¥%.2f", fen / 100.0);
  }

  @Transactional
  public Map<String, Object> deliverySettings(
      long user, long storeId, String mode, String point, long version) {
    requireOwnedStore(user, storeId);
    var store = db.lockStore(storeId);
    require(n(store, "version") == version, "STORE_CHANGED", "门店已更新，请刷新后再试");
    point = point == null ? "" : point.strip();
    if (!"RIDER".equals(mode) || point.isBlank() || point.length() > 200)
      throw new ApiException(400, "INVALID_DELIVERY_SETTINGS", "请选择骑手配送并填写门店取餐点");
    db.deliverySettings(storeId, point);
    db.insertMerchantAudit(
        user, storeId, "DELIVERY_SETTINGS", "STORE", Long.toString(storeId), "更新配送方式和取餐点");
    evictAfterCommit(storeId);
    return map("deliveryMode", mode, "pickupPoint", point, "version", version + 1);
  }

  private void evictAfterCommit(long storeId) {
    if (TransactionSynchronizationManager.isSynchronizationActive()) {
      TransactionSynchronizationManager.registerSynchronization(
          new TransactionSynchronization() {
            @Override
            public void afterCommit() {
              catalog.evictMenu(storeId);
            }
          });
    } else {
      catalog.evictMenu(storeId);
    }
  }
}
