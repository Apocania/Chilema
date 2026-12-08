package com.chilema;

import static com.chilema.Data.*;

import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/internal/lab")
@ConditionalOnProperty(name = "chilema.lab.enabled", havingValue = "true")
public class LabController {
  private final String instanceId = id();
  private final JdbcTemplate jdbc;
  private final Db db;
  private final PasswordEncoder encoder;
  private final LabJournal journal;
  private final String sessionCookie;
  private static final Map<String, String> TABLES =
      Map.ofEntries(
          Map.entry("users", "id,username,display_name,role"),
          Map.entry("orders", "*"),
          Map.entry("payments", "*"),
          Map.entry("refunds", "*"),
          Map.entry("wallet_accounts", "*"),
          Map.entry("wallet_ledger", "*"),
          Map.entry("inventory", "*"),
          Map.entry("stock_reservations", "*"),
          Map.entry("user_coupons", "*"),
          Map.entry("coupon_templates", "*"),
          Map.entry("outbox_events", "*"),
          Map.entry("consumer_receipts", "*"),
          Map.entry("behavior_events", "*"),
          Map.entry("lab_fixtures", "*"),
          Map.entry("lab_rules", "*"),
          Map.entry("products", "*"),
          Map.entry("skus", "*"),
          Map.entry("stores", "*"),
          Map.entry("merchant_stores", "*"),
          Map.entry("merchant_audit_logs", "*"),
          Map.entry("rider_profiles", "user_id,accepting_tasks,created_at"),
          Map.entry(
              "delivery_tasks",
              "id,order_id,rider_id,status,version,created_at,claimed_at,picked_up_at,delivered_at"),
          Map.entry(
              "delivery_task_events",
              "task_id,task_version,actor_id,action,from_status,to_status,created_at"));

  public LabController(
      JdbcTemplate jdbc,
      Db db,
      PasswordEncoder encoder,
      LabJournal journal,
      @Value("${chilema.session-cookie}") String sessionCookie) {
    this.jdbc = jdbc;
    this.db = db;
    this.encoder = encoder;
    this.journal = journal;
    this.sessionCookie = sessionCookie;
  }

  private void writable() {
    if (!"chilema_lab".equals(jdbc.queryForObject("SELECT DATABASE()", String.class)))
      throw new ApiException(403, "LAB_DATABASE_REQUIRED", "场景操作仅允许独立验收数据库");
  }

  private Object clean(Object value) {
    if (value instanceof Timestamp t) return t.toInstant().toString();
    if (value instanceof java.time.LocalDateTime t) return t.toInstant(ZoneOffset.UTC).toString();
    if (value instanceof byte[] b) return new String(b, StandardCharsets.UTF_8);
    if (value instanceof Map<?, ?> m) {
      var out = new LinkedHashMap<String, Object>();
      m.forEach((k, v) -> out.put(k.toString(), clean(v)));
      return out;
    }
    if (value instanceof List<?> l) return l.stream().map(this::clean).toList();
    return value;
  }

  @GetMapping("/state")
  Object state() {
    var counts = new LinkedHashMap<String, Object>();
    for (String table : TABLES.keySet())
      counts.put(table, jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Long.class));
    var runtime = Runtime.getRuntime();
    return map(
        "instanceId",
        instanceId,
        "database",
        jdbc.queryForObject("SELECT DATABASE()", String.class),
        "at",
        Instant.now().toString(),
        "counts",
        counts,
        "tables",
        TABLES.keySet().stream().sorted().toList(),
        "delivery",
        clean(
            jdbc.queryForMap(
                "SELECT COUNT(IF(status='OPEN',1,NULL))"
                    + " waiting,COALESCE(MAX(IF(status='OPEN',TIMESTAMPDIFF(SECOND,created_at,UTC_TIMESTAMP()),NULL)),0)"
                    + " longest_wait_seconds,COUNT(IF(status IN ('ASSIGNED','PICKED_UP'),1,NULL))"
                    + " active,COUNT(issue_note) open_issues FROM delivery_tasks")),
        "heapUsed",
        runtime.totalMemory() - runtime.freeMemory(),
        "heapMax",
        runtime.maxMemory(),
        "uptimeMs",
        ManagementFactory.getRuntimeMXBean().getUptime(),
        "pid",
        ProcessHandle.current().pid(),
        "reconciliation",
        reconcile(null));
  }

  @GetMapping("/table/{name}")
  Object table(@PathVariable String name, @RequestParam(defaultValue = "0") int page) {
    if (!TABLES.containsKey(name) || page < 0 || page > 100000)
      throw new ApiException(400, "INVALID_TABLE", "不支持的数据表或页码");
    return map(
        "name",
        name,
        "page",
        page,
        "pageSize",
        30,
        "total",
        jdbc.queryForObject("SELECT COUNT(*) FROM " + name, Long.class),
        "rows",
        clean(
            jdbc.queryForList(
                "SELECT "
                    + TABLES.get(name)
                    + " FROM "
                    + name
                    + " ORDER BY 1 DESC LIMIT 30 OFFSET ?",
                page * 30)));
  }

  @GetMapping("/requests")
  Object requests(@RequestParam(required = false) String runId) {
    return journal.list(runId);
  }

  @PostMapping("/fixture")
  @Transactional
  Object fixture(@RequestBody Map<String, Object> input) {
    writable();
    String run = UUID.fromString(s(input, "runId")).toString(), scenario = s(input, "scenario");
    int participants = Math.max(1, Math.min(100, (int) n(input, "participants")));
    long balance =
        scenario.equals("insufficient-balance") ? 1000 : scenario.equals("load") ? 50000000 : 50000;
    int stock = scenario.equals("stock-race") ? 1 : scenario.equals("load") ? 100000 : 10;
    List<Map<String, Object>> actors = new ArrayList<>();
    for (int i = 0; i < participants; i++)
      actors.add(actor("lab-" + run.substring(0, 12) + "-" + i, s(input, "password"), balance));
    db.lockSeed();
    long user = n(actors.getFirst(), "id"),
        store = db.nextStoreId(),
        product = db.nextProductId(),
        sku = db.nextSkuId();
    jdbc.update(
        "INSERT INTO"
            + " stores(id,name,category,description,image,is_open,delivery_fee,packaging_fee,min_spend,discount_threshold,discount_amount,eta_minutes,fulfillment_mode,delivery_mode)"
            + " SELECT ?,?,'家常菜','独立验收场景餐品','rice',TRUE,300,200,0,3500,500,25,'SIMULATED','SIMULATED' FROM stores WHERE"
            + " id=1",
        store,
        "实验餐厅 · " + run.substring(0, 8));
    jdbc.update(
        "INSERT INTO products(id,store_id,name,description,category,tags,image,active)"
            + " VALUES(?,?,'照烧实验饭','场景专属餐品，库存与其他实验隔离','家常菜','模拟餐品','rice',TRUE)",
        product,
        store);
    jdbc.update("INSERT INTO skus(id,product_id,name,price) VALUES(?,?,'标准份',2200)", sku, product);
    if (input.get("category") instanceof String category) {
      if (!Set.of("家常菜", "轻食", "面食", "饮品").contains(category))
        throw new ApiException(400, "INVALID_FIXTURE", "验收类目无效");
      jdbc.update("UPDATE stores SET category=? WHERE id=?", category, store);
    }
    if (input.get("productName") instanceof String productName) {
      if (productName.isBlank() || productName.length() > 100)
        throw new ApiException(400, "INVALID_FIXTURE", "验收餐品名称无效");
      jdbc.update("UPDATE products SET name=? WHERE id=?", productName, product);
    }
    if (Boolean.TRUE.equals(input.get("declaredRecipe")))
      jdbc.update(
          "UPDATE products SET"
              + " spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('鸡肉','大米') WHERE"
              + " id=?",
          product);
    if (Boolean.TRUE.equals(input.get("personalizationPreview")))
      for (var actor : actors)
        jdbc.update(
            "INSERT INTO user_profile_state(user_id,data_origin) VALUES(?,'TEST')", n(actor, "id"));
    jdbc.update("INSERT INTO inventory(sku_id,on_hand,reserved) VALUES(?,?,0)", sku, stock);
    jdbc.update(
        "INSERT INTO coupon_templates(id,store_id,name,threshold_amount,discount_amount,expires_at)"
            + " VALUES(?,?,'实验优惠券',2000,400,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 365 DAY))",
        store,
        store);
    jdbc.update(
        "INSERT INTO"
            + " lab_fixtures(run_id,scenario,user_id,contender_id,store_id,product_id,sku_id,opening_balance,initial_stock)"
            + " VALUES(?,?,?,?,?,?,?,?,?)",
        run,
        scenario,
        user,
        actors.size() > 1 ? n(actors.get(1), "id") : null,
        store,
        product,
        sku,
        balance,
        stock);
    return map(
        "runId",
        run,
        "scenario",
        scenario,
        "storeId",
        store,
        "productId",
        product,
        "skuId",
        sku,
        "couponTemplateId",
        store,
        "actors",
        actors,
        "initialBalance",
        balance,
        "initialStock",
        stock);
  }

  private Map<String, Object> actor(String name, String password, long balance) {
    if (password == null || password.length() < 10)
      throw new ApiException(400, "INVALID_PASSWORD", "测试密码不完整");
    db.insertUser(name, "验收用户", encoder.encode(password));
    long user = n(db.userByName(name), "id");
    db.createCart(user);
    db.createAddress(user);
    jdbc.update("INSERT INTO wallet_accounts VALUES(?,?)", user, balance);
    jdbc.update(
        "INSERT INTO wallet_ledger(user_id,business_type,business_id,amount,balance_after)"
            + " VALUES(?,'OPENING','opening',?,?)",
        user,
        balance,
        balance);
    String session = id() + id();
    db.session(hash(session), user);
    return map(
        "id",
        user,
        "username",
        name,
        "addressId",
        n(db.addresses(user).getFirst(), "id"),
        "sessionCookie",
        sessionCookie + "=" + session);
  }

  @PostMapping("/actor")
  @Transactional
  Object actorEndpoint(@RequestBody Map<String, Object> input) {
    writable();
    return actor("e2e-" + id().substring(0, 12), s(input, "password"), 50000);
  }

  private Map<String, Object> fixtureRow(String run) {
    var rows = jdbc.queryForList("SELECT * FROM lab_fixtures WHERE run_id=?", run);
    if (rows.isEmpty()) throw new ApiException(404, "RUN_NOT_FOUND", "测试场景不存在");
    return rows.getFirst();
  }

  @PostMapping("/fixture/{run}/rule")
  @Transactional
  Object rule(@PathVariable String run, @RequestBody Map<String, Object> input) {
    writable();
    fixtureRow(run);
    String kind = s(input, "kind");
    if (!Set.of("quote-expired", "order-expired", "payment-rollback").contains(kind))
      throw new ApiException(400, "INVALID_RULE", "不支持的测试检查点");
    jdbc.update(
        "INSERT INTO lab_rules(run_id,kind,remaining,expires_at)"
            + " VALUES(?,?,1,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 120 SECOND)) ON DUPLICATE KEY"
            + " UPDATE remaining=1,expires_at=VALUES(expires_at)",
        run,
        kind);
    return map("armed", true, "kind", kind);
  }

  @PostMapping("/fixture/{run}/recover")
  @Transactional
  Object recover(@PathVariable String run) {
    writable();
    var f = fixtureRow(run);
    jdbc.update("DELETE FROM lab_rules WHERE run_id=?", run);
    long user = n(f, "user_id");
    if ("insufficient-balance".equals(s(f, "scenario"))) {
      db.lockUser(user);
      db.lockWallet(user);
      long amount = Math.max(0, 50000 - db.balance(user));
      if (amount > 0) {
        db.credit(user, amount);
        db.appendLedger(user, "LAB_ADJUSTMENT", id(), amount, db.balance(user));
      }
    }
    return map("restored", true);
  }

  @GetMapping("/fixture/{run}")
  Object snapshot(@PathVariable String run) {
    var f = fixtureRow(run);
    long user = n(f, "user_id"), sku = n(f, "sku_id");
    return map(
        "fixture",
        clean(f),
        "wallet",
        clean(jdbc.queryForList("SELECT * FROM wallet_accounts WHERE user_id=?", user)),
        "ledger",
        clean(db.ledger(user)),
        "orders",
        clean(
            jdbc.queryForList(
                "SELECT"
                    + " id,user_id,payment_state,fulfillment_state,total_amount,expires_at,created_at,next_run_at"
                    + " FROM orders WHERE store_id=? ORDER BY created_at DESC LIMIT 100",
                n(f, "store_id"))),
        "deliveries",
        clean(
            jdbc.queryForList(
                "SELECT t.order_id,t.id"
                    + " task_id,t.status,t.version,e.task_version,e.action,e.created_at FROM"
                    + " delivery_tasks t JOIN orders o ON o.id=t.order_id JOIN delivery_task_events"
                    + " e ON e.task_id=t.id WHERE o.store_id=? ORDER BY e.created_at"
                    + " DESC,t.id,e.task_version DESC LIMIT 100",
                n(f, "store_id"))),
        "inventory",
        clean(jdbc.queryForList("SELECT * FROM inventory WHERE sku_id=?", sku)),
        "reservations",
        clean(jdbc.queryForList("SELECT * FROM stock_reservations WHERE sku_id=?", sku)),
        "payments",
        clean(
            jdbc.queryForList(
                "SELECT p.* FROM payments p JOIN orders o ON o.id=p.order_id WHERE o.store_id=?",
                n(f, "store_id"))),
        "outbox",
        clean(
            jdbc.queryForList(
                "SELECT e.id,e.aggregate_id,e.event_type,e.status,e.attempts,e.last_error FROM"
                    + " outbox_events e JOIN orders o ON o.id=e.aggregate_id WHERE o.store_id=?"
                    + " ORDER BY e.created_at DESC LIMIT 100",
                n(f, "store_id"))),
        "rules",
        clean(jdbc.queryForList("SELECT * FROM lab_rules WHERE run_id=?", run)),
        "reconciliation",
        reconcile(n(f, "store_id")));
  }

  private Object reconcile(Long store) {
    String scope =
        store == null
            ? ""
            : " AND i.sku_id IN(SELECT s.id FROM skus s JOIN products p ON p.id=s.product_id WHERE"
                + " p.store_id="
                + store
                + ")";
    long inventory =
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM inventory i LEFT JOIN (SELECT"
                + " sku_id,SUM(IF(state='HELD',quantity,0)) held FROM stock_reservations GROUP BY"
                + " sku_id) r ON i.sku_id=r.sku_id WHERE i.reserved<>COALESCE(r.held,0)"
                + scope,
            Long.class);
    long wallet =
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM wallet_accounts w LEFT JOIN (SELECT user_id,SUM(amount) balance"
                + " FROM wallet_ledger GROUP BY user_id) l ON w.user_id=l.user_id WHERE"
                + " w.balance<>COALESCE(l.balance,0)",
            Long.class);
    return map("walletMismatch", wallet, "inventoryMismatch", inventory);
  }
}
