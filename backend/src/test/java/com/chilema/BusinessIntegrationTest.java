package com.chilema;

import static com.chilema.Data.*;
import static org.junit.jupiter.api.Assertions.*;

import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.utility.DockerImageName;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"chilema.workers-enabled=false", "chilema.order-ttl-seconds=900"})
class BusinessIntegrationTest {
  @Container
  static MySQLContainer<?> mysql =
      new MySQLContainer<>(DockerImageName.parse("mysql:8.4.7"))
          .withCommand(
              "--log-bin-trust-function-creators=1"); // Enables the disposable fault-injection

  // trigger.

  @Container
  static GenericContainer<?> redis =
      new GenericContainer<>(DockerImageName.parse("redis:8.2.3-alpine")).withExposedPorts(6379);

  @Container
  static GenericContainer<?> rabbit =
      new GenericContainer<>(DockerImageName.parse("rabbitmq:4.2.1-alpine"))
          .withEnv("RABBITMQ_DEFAULT_USER", "test")
          .withEnv("RABBITMQ_DEFAULT_PASS", "test-password")
          .withExposedPorts(5672);

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry r) {
    r.add("spring.datasource.url", mysql::getJdbcUrl);
    r.add("spring.datasource.username", mysql::getUsername);
    r.add("spring.datasource.password", mysql::getPassword);
    r.add("spring.data.redis.host", redis::getHost);
    r.add("spring.data.redis.port", () -> redis.getMappedPort(6379));
    r.add("spring.rabbitmq.host", rabbit::getHost);
    r.add("spring.rabbitmq.port", () -> rabbit.getMappedPort(5672));
    r.add("spring.rabbitmq.username", () -> "test");
    r.add("spring.rabbitmq.password", () -> "test-password");
  }

  @Autowired Db db;
  @Autowired ShopService shop;
  @Autowired OrderService orders;
  @Autowired FulfillmentService fulfillment;
  @Autowired TransactionTemplate tx;
  @Autowired PasswordEncoder encoder;
  @Autowired org.springframework.jdbc.core.JdbcTemplate jdbc;
  @Autowired AgentRunService agentRuns;
  @Autowired AgentToolService agentTools;
  @Autowired AgentCardService agentCards;
  @Autowired AgentCheckoutService agentCheckout;
  @Autowired ModelSettingsService agentModels;
  @Autowired Json json;

  long newUser() {
    return Objects.requireNonNull(
        tx.execute(
            s -> {
              String name = "test-" + id();
              db.insertUser(name, "测试用户", encoder.encode("test-password"));
              long user = n(db.userByName(name), "id");
              db.createCart(user);
              db.createAddress(user);
              db.createWallet(user);
              db.opening(user);
              return user;
            }));
  }

  Map<String, Object> create(long user, long sku) {
    long version = n(shop.cart(user), "version");
    shop.change(user, new Requests.CartChange(version, sku, 1, "", false));
    long address = n(db.addresses(user).getFirst(), "id");
    var quote = shop.quote(user, new Requests.Quote(address, null));
    return orders.place(
        user, id(), new Requests.PlaceOrder(s(quote, "quoteId"), n(quote, "cartVersion")));
  }

  @Test
  void checkoutPaymentRefundAndReplayPreserveLedger() {
    long user = newUser();
    var order = create(user, 1011);
    String orderId = s(order, "id"), key = id();
    var paid = orders.pay(user, orderId, key);
    assertEquals("PAID", paid.get("paymentState"));
    orders.pay(user, orderId, key);
    orders.pay(user, orderId, id());
    assertEquals(50000 - n(order, "total"), db.balance(user));
    assertEquals(2, db.ledger(user).size());
    orders.cancel(user, orderId, id());
    orders.cancel(user, orderId, id());
    assertEquals(50000, db.balance(user));
    assertEquals(3, db.ledger(user).size());
    assertEquals("RETURNED", db.reservations(orderId).getFirst().get("state"));
  }

  @Test
  void pendingCancellationReleasesStockAndCoupon() {
    long user = newUser();
    shop.claim(user, 1);
    var coupon = shop.coupons(user, 1L).getFirst();
    shop.change(user, new Requests.CartChange(0, 1011, 1, "", false));
    var quote =
        shop.quote(
            user,
            new Requests.Quote(n(db.addresses(user).getFirst(), "id"), n(coupon, "userCouponId")));
    var order =
        orders.place(
            user, id(), new Requests.PlaceOrder(s(quote, "quoteId"), n(quote, "cartVersion")));
    orders.cancel(user, s(order, "id"), id());
    assertEquals("AVAILABLE", shop.coupons(user, 1L).getFirst().get("state"));
    assertEquals("RELEASED", db.reservations(s(order, "id")).getFirst().get("state"));
    assertEquals(50000, db.balance(user));
  }

  @Test
  void quoteOnlyCreatesOneOrderAndRejectsChangedPayload() {
    long user = newUser();
    shop.change(user, new Requests.CartChange(0, 1021, 1, "", false));
    var quote = shop.quote(user, new Requests.Quote(n(db.addresses(user).getFirst(), "id"), null));
    String key = id();
    var request = new Requests.PlaceOrder(s(quote, "quoteId"), n(quote, "cartVersion"));
    var first = orders.place(user, key, request);
    var second = orders.place(user, id(), request);
    assertEquals(first.get("id"), second.get("id"));
    assertEquals(1, orders.list(user).size());
    assertThrows(
        ApiException.class, () -> orders.place(user, key, new Requests.PlaceOrder(id(), 0)));
  }

  @Test
  void twoUsersCannotConsumeLastStock() throws Exception {
    long a = newUser(), b = newUser();
    tx.executeWithoutResult(
        s -> {
          db.lockSku(1041);
          jdbc.update("UPDATE inventory SET on_hand=1,reserved=0 WHERE sku_id=1041");
        });
    shop.change(a, new Requests.CartChange(0, 1041, 1, "", false));
    shop.change(b, new Requests.CartChange(0, 1041, 1, "", false));
    tx.executeWithoutResult(
        s -> {
          jdbc.update("UPDATE stores SET min_spend=0 WHERE id=1");
        });
    var qa = shop.quote(a, new Requests.Quote(n(db.addresses(a).getFirst(), "id"), null));
    var qb = shop.quote(b, new Requests.Quote(n(db.addresses(b).getFirst(), "id"), null));
    try (var pool = Executors.newFixedThreadPool(2)) {
      var gate = new CountDownLatch(1);
      var results =
          List.of(pool.submit(() -> attempt(a, qa, gate)), pool.submit(() -> attempt(b, qb, gate)));
      gate.countDown();
      int successes = 0;
      for (var result : results) if (result.get(15, TimeUnit.SECONDS)) successes++;
      assertEquals(1, successes);
    } finally {
      tx.executeWithoutResult(
          s -> {
            jdbc.update("UPDATE stores SET min_spend=1500 WHERE id=1");
          });
    }
  }

  boolean attempt(long user, Map<String, Object> quote, CountDownLatch gate) throws Exception {
    gate.await();
    try {
      orders.place(
          user, id(), new Requests.PlaceOrder(s(quote, "quoteId"), n(quote, "cartVersion")));
      return true;
    } catch (ApiException e) {
      assertEquals("OUT_OF_STOCK", e.code);
      return false;
    }
  }

  @Test
  void duplicatedPaidEventDoesNotRescheduleOrDuplicateReceipt() {
    long user = newUser();
    var order = create(user, 3011);
    String oid = s(order, "id");
    orders.pay(user, oid, id());
    var event = map("eventId", id(), "orderId", oid, "type", "order.paid");
    fulfillment.consume(event);
    long version = n(db.orderById(oid), "version");
    fulfillment.consume(event);
    assertEquals(version, n(db.orderById(oid), "version"));
    assertEquals(1, db.receipt("simulated-fulfillment", s(event, "eventId")));
  }

  @Test
  void cannotAccessAnotherUsersOrder() {
    long owner = newUser(), other = newUser();
    String oid = s(create(owner, 3011), "id");
    assertEquals(404, assertThrows(ApiException.class, () -> orders.get(other, oid)).status);
  }

  @Test
  void sameOrderConcurrentPaymentsDebitOnlyOnce() throws Exception {
    long user = newUser();
    var order = create(user, 1011);
    String oid = s(order, "id");
    try (var pool = Executors.newFixedThreadPool(8)) {
      var futures = new ArrayList<Future<?>>();
      for (int i = 0; i < 20; i++) futures.add(pool.submit(() -> orders.pay(user, oid, Data.id())));
      for (var future : futures) future.get(20, TimeUnit.SECONDS);
    }
    assertEquals(50000 - n(order, "total"), db.balance(user));
    assertEquals(2, db.ledger(user).size());
  }

  @Test
  void redisLockExcludesAnotherJvm() throws Exception {
    String binary =
        java.nio.file.Path.of(
                System.getProperty("java.home"),
                "bin",
                System.getProperty("os.name").startsWith("Windows") ? "java.exe" : "java")
            .toString();
    String
        classpath =
            System.getProperty("surefire.test.class.path", System.getProperty("java.class.path")),
        key = "chilema:test:lease:" + id();
    var command =
        List.of(
            binary,
            "-cp",
            classpath,
            "com.chilema.RedisLeaseProcess",
            redis.getHost(),
            String.valueOf(redis.getMappedPort(6379)),
            key);
    Process a = new ProcessBuilder(command).redirectErrorStream(true).start(),
        b = new ProcessBuilder(command).redirectErrorStream(true).start();
    try {
      assertTrue(a.waitFor(20, TimeUnit.SECONDS));
      assertTrue(b.waitFor(20, TimeUnit.SECONDS));
      assertEquals(0, a.exitValue());
      assertEquals(0, b.exitValue());
      String outA = new String(a.getInputStream().readAllBytes()),
          outB = new String(b.getInputStream().readAllBytes());
      assertEquals(
          1, (outA.contains("LOCK_ACQUIRED") ? 1 : 0) + (outB.contains("LOCK_ACQUIRED") ? 1 : 0));
      assertEquals(1, (outA.contains("LOCK_BUSY") ? 1 : 0) + (outB.contains("LOCK_BUSY") ? 1 : 0));
    } finally {
      a.destroyForcibly();
      b.destroyForcibly();
    }
  }

  @Test
  void expiredOrdersCannotDebitAndReleaseReservationOnce() {
    long user = newUser();
    var order = create(user, 3011);
    String oid = s(order, "id");
    jdbc.update(
        "UPDATE orders SET expires_at=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 SECOND) WHERE id=?",
        oid);
    orders.expire(oid);
    orders.expire(oid);
    assertEquals("CLOSED", orders.get(user, oid).get("paymentState"));
    assertEquals("RELEASED", db.reservations(oid).getFirst().get("state"));
    assertThrows(ApiException.class, () -> orders.pay(user, oid, id()));
    assertEquals(50000, db.balance(user));
  }

  @Test
  void priceChangesRequireNewConfirmationAndNeverReserve() {
    long user = newUser();
    shop.change(user, new Requests.CartChange(0, 3031, 1, "", false));
    var quote = shop.quote(user, new Requests.Quote(n(db.addresses(user).getFirst(), "id"), null));
    jdbc.update("UPDATE skus SET price=price+100,version=version+1 WHERE id=3031");
    try {
      var failure =
          assertThrows(
              ApiException.class,
              () ->
                  orders.place(
                      user,
                      id(),
                      new Requests.PlaceOrder(s(quote, "quoteId"), n(quote, "cartVersion"))));
      assertEquals("PRICE_CHANGED", failure.code);
      assertTrue(orders.list(user).isEmpty());
      assertEquals(50000, db.balance(user));
    } finally {
      jdbc.update("UPDATE skus SET price=price-100,version=version+1 WHERE id=3031");
    }
  }

  @Test
  void paymentCrossingExpiryRollsBackDebitBeforeTimeoutClose() {
    long user = newUser();
    String oid = s(create(user, 3011), "id");
    jdbc.execute(
        "CREATE TRIGGER test_slow_debit BEFORE UPDATE ON wallet_accounts FOR EACH ROW BEGIN IF"
            + " OLD.user_id="
            + user
            + " THEN DO SLEEP(1); END IF; END");
    try {
      jdbc.update(
          "UPDATE orders SET expires_at=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 500000 MICROSECOND)"
              + " WHERE id=?",
          oid);
      assertEquals(
          "ORDER_EXPIRED",
          assertThrows(ApiException.class, () -> orders.pay(user, oid, id())).code);
      assertEquals(50000, db.balance(user));
      assertNull(db.paymentByOrder(oid));
      assertEquals("HELD", db.reservations(oid).getFirst().get("state"));
      orders.expire(oid);
      assertEquals("CLOSED", orders.get(user, oid).get("paymentState"));
      assertEquals("RELEASED", db.reservations(oid).getFirst().get("state"));
    } finally {
      jdbc.execute("DROP TRIGGER test_slow_debit");
    }
  }

  @Test
  void paymentAndTimeoutWorkerCompeteWithoutLeakingStock() throws Exception {
    long user = newUser();
    String oid = s(create(user, 3011), "id");
    jdbc.update("UPDATE orders SET expires_at=UTC_TIMESTAMP(6) WHERE id=?", oid);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var gate = new CountDownLatch(1);
      var payment =
          pool.submit(
              () -> {
                gate.await();
                assertThrows(ApiException.class, () -> orders.pay(user, oid, id()));
                return null;
              });
      var timeout =
          pool.submit(
              () -> {
                gate.await();
                orders.expire(oid);
                return null;
              });
      gate.countDown();
      payment.get(10, TimeUnit.SECONDS);
      timeout.get(10, TimeUnit.SECONDS);
    }
    assertEquals(50000, db.balance(user));
    assertNull(db.paymentByOrder(oid));
    assertEquals("CLOSED", orders.get(user, oid).get("paymentState"));
    assertEquals("RELEASED", db.reservations(oid).getFirst().get("state"));
  }

  @Test
  void ledgerFailureRollsBackWalletPaymentAndStockChanges() {
    long user = newUser();
    var order = create(user, 1011);
    String oid = s(order, "id");
    jdbc.execute(
        "CREATE TRIGGER test_ledger_failure BEFORE INSERT ON wallet_ledger FOR EACH ROW BEGIN IF"
            + " NEW.user_id="
            + user
            + " AND NEW.business_type='PAYMENT' THEN SIGNAL SQLSTATE '45000' SET"
            + " MESSAGE_TEXT='injected ledger failure'; END IF; END");
    try {
      assertThrows(RuntimeException.class, () -> orders.pay(user, oid, id()));
      assertEquals(50000, db.balance(user));
      assertEquals("PENDING", orders.get(user, oid).get("paymentState"));
      assertNull(db.paymentByOrder(oid));
      assertEquals("HELD", db.reservations(oid).getFirst().get("state"));
    } finally {
      jdbc.execute("DROP TRIGGER test_ledger_failure");
    }
  }

  @Test
  void fulfillmentPortRejectsCancellationAfterAcceptance() {
    long user = newUser();
    String oid = s(create(user, 3011), "id");
    orders.pay(user, oid, id());
    fulfillment.accept(oid);
    assertEquals(
        "CANNOT_CANCEL",
        assertThrows(ApiException.class, () -> orders.cancel(user, oid, id())).code);
    fulfillment.prepare(oid);
    fulfillment.collect(oid);
    fulfillment.complete(oid);
    fulfillment.complete(oid);
    assertEquals("COMPLETED", orders.get(user, oid).get("fulfillmentState"));
  }

  Map<String, Object> agentTask(long user) {
    agentModels.save(
        new ModelSettingsService.Settings(
            true,
            "chat_completions",
            "http://127.0.0.1:9/v1",
            "integration-model",
            "",
            10,
            1024,
            8,
            16,
            120));
    String conversation = id();
    agentRuns.create(user, conversation);
    var created =
        agentRuns.message(
            user,
            conversation,
            new AgentRequests.Message(
                "30元以内，选一份鸡腿饭", id(), n(db.addresses(user).getFirst(), "id")));
    @SuppressWarnings("unchecked")
    var claimed = (Map<String, Object>) agentRuns.claim().get("run");
    assertEquals(created.get("id"), claimed.get("id"));
    return claimed;
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> agentResult(Map<String, Object> run, String name, Map<String, Object> args) {
    var result =
        agentTools.execute(
            s(run, "id"), new AgentRequests.Tool(n(run, "leaseVersion"), id(), name, args));
    assertEquals("SUCCEEDED", result.get("outcome"), json.write(result));
    return (Map<String, Object>) result.get("result");
  }

  Map<String, Object> agentCard(long user) {
    var run = agentTask(user);
    agentResult(run, "set_constraints", map("budget", 3000));
    var quote =
        agentResult(
            run,
            "quote_selection",
            map(
                "items",
                List.of(map("skuId", 1011, "quantity", 1, "note", "")),
                "addressId",
                n(db.addresses(user).getFirst(), "id"),
                "couponId",
                null));
    var presented =
        agentResult(
            run, "present_order_card", map("quoteId", s(quote, "quoteId"), "reason", "满足本次预算"));
    agentRuns.finish(
        s(run, "id"),
        map("leaseVersion", n(run, "leaseVersion"), "text", "选餐卡片已准备好", "failed", false));
    return agentCards.view(user, s(presented, "cardId"));
  }

  @Test
  void agentDraftDoesNotChangeManualCartOrReserveStock() {
    long user = newUser();
    shop.change(user, new Requests.CartChange(0, 1021, 2, "", false));
    var before = shop.cart(user);
    int reserved =
        jdbc.queryForObject("SELECT reserved FROM inventory WHERE sku_id=1011", Integer.class);
    var card = agentCard(user);
    assertEquals("QUOTED", card.get("status"));
    assertEquals(before, shop.cart(user));
    assertEquals(
        reserved,
        jdbc.queryForObject("SELECT reserved FROM inventory WHERE sku_id=1011", Integer.class));
    assertTrue(orders.list(user).isEmpty());
  }

  @Test
  @SuppressWarnings("unchecked")
  void cardCheckoutAndReplayDebitOnceThenProjectRefund() {
    long user = newUser();
    shop.change(user, new Requests.CartChange(0, 1021, 1, "", false));
    var cart = shop.cart(user);
    var card = agentCard(user);
    String key = id(), cardId = s(card, "cardId");
    var paid = agentCheckout.checkout(user, cardId, n(card, "cardRevision"), key);
    assertEquals("PAID", paid.get("paymentState"));
    assertEquals(
        json.canonical(paid),
        json.canonical(agentCheckout.checkout(user, cardId, n(card, "cardRevision"), key)));
    assertEquals(
        paid.get("id"),
        agentCheckout.checkout(user, cardId, n(card, "cardRevision"), id()).get("id"));
    assertEquals(50000 - n(paid, "total"), db.balance(user));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM payments WHERE order_id=?", Integer.class, s(paid, "id")));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM wallet_ledger WHERE user_id=? AND business_type='PAYMENT'",
            Integer.class,
            user));
    assertEquals(cart, shop.cart(user));
    assertEquals("PAID", agentCards.view(user, cardId).get("status"));
    orders.cancel(user, s(paid, "id"), id());
    assertEquals("REFUNDED", agentCards.view(user, cardId).get("status"));
    assertEquals(50000, db.balance(user));
    String conversation = s(card, "conversationId");
    var followup =
        agentRuns.message(user, conversation, new AgentRequests.Message("上一单退款了吗", id(), null));
    var resumed = (Map<String, Object>) agentRuns.claim().get("run");
    assertEquals(followup.get("id"), resumed.get("id"));
    var references = (List<Map<String, Object>>) resumed.get("cards");
    assertEquals(s(paid, "id"), references.getFirst().get("orderId"));
    assertEquals("REFUNDED", references.getFirst().get("paymentState"));
    assertFalse(
        ((Map<String, Object>) references.getFirst().get("selection")).containsKey("address"));
    agentRuns.cancel(user, conversation);
  }

  @Test
  void insufficientCardBalanceRollsBackNewOrderAndReservation() {
    long user = newUser();
    var card = agentCard(user);
    tx.executeWithoutResult(
        status -> {
          db.lockWallet(user);
          db.debit(user, 49999);
          db.appendLedger(user, "TEST_ADJUSTMENT", id(), -49999, 1);
        });
    int stock =
        jdbc.queryForObject("SELECT on_hand FROM inventory WHERE sku_id=1011", Integer.class);
    assertEquals(
        "INSUFFICIENT_BALANCE",
        assertThrows(
                ApiException.class,
                () ->
                    agentCheckout.checkout(user, s(card, "cardId"), n(card, "cardRevision"), id()))
            .code);
    assertTrue(orders.list(user).isEmpty());
    assertEquals(1, db.balance(user));
    assertEquals(
        stock,
        jdbc.queryForObject("SELECT on_hand FROM inventory WHERE sku_id=1011", Integer.class));
    assertEquals("QUOTED", agentCards.view(user, s(card, "cardId")).get("status"));
  }

  @Test
  void staleCardNeedsNewPriceConfirmationAndRejectsOtherUser() {
    long user = newUser(), other = newUser();
    var card = agentCard(user);
    assertEquals(
        404,
        assertThrows(
                ApiException.class, () -> agentCheckout.checkout(other, s(card, "cardId"), 1, id()))
            .status);
    jdbc.update("UPDATE skus SET price=price+100,version=version+1 WHERE id=1011");
    try {
      assertEquals(
          "PRICE_CHANGED",
          assertThrows(
                  ApiException.class,
                  () -> agentCheckout.checkout(user, s(card, "cardId"), 1, id()))
              .code);
      assertTrue(orders.list(user).isEmpty());
      var refreshed = agentCards.refresh(user, s(card, "cardId"), 1);
      assertEquals(2, n(refreshed, "cardRevision"));
      assertEquals(
          "CARD_CHANGED",
          assertThrows(
                  ApiException.class,
                  () -> agentCheckout.checkout(user, s(card, "cardId"), 1, id()))
              .code);
      assertEquals(
          "PAID", agentCheckout.checkout(user, s(card, "cardId"), 2, id()).get("paymentState"));
    } finally {
      jdbc.update("UPDATE skus SET price=price-100,version=version+1 WHERE id=1011");
    }
  }

  @Test
  void toolRecoveryReplaysOneStepAndFencesExpiredWorker() {
    long user = newUser();
    var run = agentTask(user);
    String step = id(), runId = s(run, "id");
    var request = new AgentRequests.Tool(n(run, "leaseVersion"), step, "list_stores", map());
    assertEquals(
        json.canonical(agentTools.execute(runId, request)),
        json.canonical(agentTools.execute(runId, request)));
    assertEquals(
        1,
        jdbc.queryForObject("SELECT tool_count FROM agent_runs WHERE id=?", Integer.class, runId));
    jdbc.update(
        "UPDATE agent_runs SET lease_until=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 SECOND) WHERE id=?",
        runId);
    @SuppressWarnings("unchecked")
    var resumed = (Map<String, Object>) agentRuns.claim().get("run");
    assertEquals(runId, resumed.get("id"));
    assertTrue(n(resumed, "leaseVersion") > n(run, "leaseVersion"));
    assertEquals(
        "RUN_NO_LONGER_ACTIVE",
        assertThrows(ApiException.class, () -> agentTools.execute(runId, request)).code);
    var denied =
        agentTools.execute(
            runId, new AgentRequests.Tool(n(resumed, "leaseVersion"), id(), "pay_order", map()));
    assertEquals("FAILED", denied.get("outcome"));
    assertEquals("INVALID_TOOL", ((Map<?, ?>) denied.get("result")).get("code"));
    agentRuns.cancel(user, s(run, "conversationId"));
  }

  @Test
  void rejectedToolCountsOnceAndDoesNotCoerceAQuantity() {
    long user = newUser();
    var run = agentTask(user);
    String step = id();
    var args =
        map(
            "items",
            List.of(map("skuId", 1011, "quantity", 1.9, "note", "")),
            "addressId",
            n(db.addresses(user).getFirst(), "id"),
            "couponId",
            null);
    var request = new AgentRequests.Tool(n(run, "leaseVersion"), step, "quote_selection", args);
    var first = agentTools.execute(s(run, "id"), request);
    assertEquals("FAILED", first.get("outcome"));
    assertEquals("INVALID_TOOL_ARGUMENTS", ((Map<?, ?>) first.get("result")).get("code"));
    assertEquals(json.canonical(first), json.canonical(agentTools.execute(s(run, "id"), request)));
    assertEquals(1, n(first, "toolCount"));
    assertEquals(
        0,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM agent_drafts WHERE run_id=?", Integer.class, s(run, "id")));
    agentRuns.cancel(user, s(run, "conversationId"));
  }

  @Test
  void unknownDatabaseFailureKeepsTheStepAndRetriesWithoutChargingAgain() {
    long user = newUser();
    var run = agentTask(user);
    String runId = s(run, "id"), trigger = "agent_fail_" + id().replace("-", "");
    jdbc.update(
        "UPDATE agent_model_settings SET max_tools=1 WHERE revision=?",
        n(agentModels.row(0), "revision"));
    var request =
        new AgentRequests.Tool(
            n(run, "leaseVersion"),
            id(),
            "quote_selection",
            map(
                "items",
                List.of(map("skuId", 1011, "quantity", 1, "note", "")),
                "addressId",
                n(db.addresses(user).getFirst(), "id"),
                "couponId",
                null));
    jdbc.execute(
        "CREATE TRIGGER "
            + trigger
            + " BEFORE INSERT ON quotes FOR EACH ROW BEGIN IF NEW.user_id="
            + user
            + " THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='isolated tool failure'; END IF;"
            + " END");
    try {
      assertThrows(
          org.springframework.dao.DataAccessException.class,
          () -> agentTools.execute(runId, request));
      assertEquals(
          "PENDING",
          jdbc.queryForObject(
              "SELECT outcome FROM agent_tool_calls WHERE run_id=? AND step_id=?",
              String.class,
              runId,
              request.stepId()));
      assertEquals(
          0,
          jdbc.queryForObject(
              "SELECT COUNT(*) FROM agent_drafts WHERE run_id=?", Integer.class, runId));
    } finally {
      jdbc.execute("DROP TRIGGER " + trigger);
    }
    var completed = agentTools.execute(runId, request);
    assertEquals("SUCCEEDED", completed.get("outcome"));
    assertEquals(1, n(completed, "toolCount"));
    assertEquals(json.canonical(completed), json.canonical(agentTools.execute(runId, request)));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM agent_drafts WHERE run_id=?", Integer.class, runId));
    assertEquals(
        "RUN_LIMIT",
        assertThrows(
                ApiException.class,
                () ->
                    agentTools.execute(
                        runId,
                        new AgentRequests.Tool(n(run, "leaseVersion"), id(), "list_stores", map())))
            .code);
    agentRuns.cancel(user, s(run, "conversationId"));
  }

  @Test
  @SuppressWarnings("unchecked")
  void newestStructuredBudgetReplacesThePreviousBudgetAndInvalidatesOldCards() {
    long user = newUser();
    var firstRun = agentTask(user);
    agentResult(firstRun, "set_constraints", map("budget", 3000));
    var firstQuote =
        agentResult(
            firstRun,
            "quote_selection",
            map(
                "items",
                List.of(map("skuId", 1011, "quantity", 1, "note", "")),
                "addressId",
                n(db.addresses(user).getFirst(), "id"),
                "couponId",
                null));
    var firstCard =
        agentResult(
            firstRun,
            "present_order_card",
            map("quoteId", s(firstQuote, "quoteId"), "reason", "原预算"));
    String conversation = s(firstRun, "conversationId");
    agentRuns.message(
        user,
        conversation,
        new AgentRequests.Message("那改成50元", id(), n(db.addresses(user).getFirst(), "id")));
    var run = (Map<String, Object>) agentRuns.claim().get("run");
    assertEquals(3000, n((Map<String, Object>) run.get("constraints"), "budget"));
    var updated = agentResult(run, "set_constraints", map("budget", 5000));
    assertEquals(5000, n(updated, "budget"));
    assertEquals("SUPERSEDED", agentCards.view(user, s(firstCard, "cardId")).get("status"));
    var quote =
        agentResult(
            run,
            "quote_selection",
            map(
                "items",
                List.of(map("skuId", 1011, "quantity", 2, "note", "")),
                "addressId",
                n(db.addresses(user).getFirst(), "id"),
                "couponId",
                null));
    assertTrue(
        n((Map<String, Object>) ((Map<String, Object>) quote.get("snapshot")).get("fees"), "total")
            > 3000);
    agentResult(run, "set_constraints", map("budget", 2000));
    var stale =
        agentTools.execute(
            s(run, "id"),
            new AgentRequests.Tool(
                n(run, "leaseVersion"),
                id(),
                "present_order_card",
                map("quoteId", s(quote, "quoteId"), "reason", "旧预算报价")));
    assertEquals("CONSTRAINTS_CHANGED", ((Map<?, ?>) stale.get("result")).get("code"));
    agentRuns.cancel(user, conversation);
  }

  @Test
  void everyWorkerWriteHonorsTheDeadlineAndLateFinishBecomesTimeout() {
    long user = newUser();
    var run = agentTask(user);
    String runId = s(run, "id");
    long lease = n(run, "leaseVersion");
    jdbc.update(
        "UPDATE agent_runs SET deadline_at=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1"
            + " SECOND),lease_until=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 30 SECOND) WHERE id=?",
        runId);
    assertEquals(
        "RUN_TIMEOUT",
        assertThrows(ApiException.class, () -> agentRuns.heartbeat(runId, lease)).code);
    assertEquals(
        "RUN_TIMEOUT",
        assertThrows(
                ApiException.class,
                () -> agentRuns.delta(runId, map("leaseVersion", lease, "turn", 0, "text", "late")))
            .code);
    assertEquals(
        "RUN_TIMEOUT",
        assertThrows(
                ApiException.class,
                () ->
                    agentRuns.checkpoint(
                        runId,
                        map(
                            "leaseVersion",
                            lease,
                            "turns",
                            0,
                            "state",
                            List.of(),
                            "pending",
                            List.of())))
            .code);
    assertEquals(
        "RUN_TIMEOUT",
        assertThrows(
                ApiException.class,
                () ->
                    agentTools.execute(
                        runId, new AgentRequests.Tool(lease, id(), "list_stores", map())))
            .code);
    assertEquals(
        "FAILED",
        agentRuns
            .finish(runId, map("leaseVersion", lease, "text", "late success", "failed", false))
            .get("state"));
    assertEquals(
        "RUN_TIMEOUT",
        jdbc.queryForObject("SELECT error_code FROM agent_runs WHERE id=?", String.class, runId));
    assertEquals(
        0,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM agent_events WHERE run_id=? AND event_type='message' AND"
                + " JSON_UNQUOTE(JSON_EXTRACT(payload,'$.role'))='assistant'",
            Integer.class,
            runId));
    var second = agentTask(user);
    String secondId = s(second, "id");
    jdbc.update(
        "UPDATE agent_runs SET deadline_at=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 SECOND) WHERE id=?",
        secondId);
    agentRuns.expireRuns();
    agentRuns.expireRuns();
    assertEquals("FAILED", agentRuns.view(agentRunsRow(secondId)).get("state"));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM agent_events WHERE run_id=? AND event_type='run.state' AND"
                + " JSON_UNQUOTE(JSON_EXTRACT(payload,'$.state'))='FAILED'",
            Integer.class,
            secondId));
  }

  Map<String, Object> agentRunsRow(String id) {
    return jdbc.queryForMap("SELECT * FROM agent_runs WHERE id=?", id);
  }

  @Test
  @SuppressWarnings("unchecked")
  void legacyCardBudgetIsRetainedAndExplicitUnlimitedBudgetIsNotRestored() throws Exception {
    long user = newUser();
    var card = agentCard(user);
    String conversation = s(card, "conversationId");
    jdbc.update(
        "UPDATE agent_conversations SET budget=NULL,constraints_version=0 WHERE id=?",
        conversation);
    jdbc.update(
        "UPDATE agent_drafts SET constraints_version=0 WHERE conversation_id=?", conversation);
    var migration =
        new org.springframework.core.io.ClassPathResource(
                "db/migration/V8__retain_existing_card_budgets.sql")
            .getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
    jdbc.execute(migration);
    assertEquals(
        3000,
        jdbc.queryForObject(
            "SELECT budget FROM agent_conversations WHERE id=?", Long.class, conversation));
    agentRuns.message(user, conversation, new AgentRequests.Message("不限预算", id(), null));
    var run = (Map<String, Object>) agentRuns.claim().get("run");
    var cleared = agentResult(run, "set_constraints", map("budget", null));
    assertNull(cleared.get("budget"));
    assertTrue(n(cleared, "version") > 0);
    jdbc.execute(migration);
    assertNull(
        jdbc.queryForObject(
            "SELECT budget FROM agent_conversations WHERE id=?", Long.class, conversation));
    agentRuns.cancel(user, conversation);
  }

  @Test
  void messageCreationDoesNotDependOnPythonCredentialStatus() {
    long user = newUser();
    String conversation = id();
    agentModels.save(
        new ModelSettingsService.Settings(
            true, "responses", "https://provider.invalid/v1", "model", id(), 10, 1024, 8, 16, 120));
    agentRuns.create(user, conversation);
    var run = agentRuns.message(user, conversation, new AgentRequests.Message("查一下菜单", id(), null));
    assertEquals("QUEUED", run.get("state"));
    agentRuns.cancel(user, conversation);
  }

  @Test
  void modelSettingsAndTaskConfigContainOnlyAnOpaqueCredentialReference() {
    String reference = id();
    agentModels.save(
        new ModelSettingsService.Settings(
            true,
            "responses",
            "https://provider.invalid/v1",
            "test",
            reference,
            10,
            1024,
            8,
            16,
            120));
    assertFalse(agentModels.view().containsKey("apiKey"));
    assertFalse(agentModels.view().containsKey("key_cipher"));
    assertFalse(Boolean.TRUE.equals(agentModels.view().get("hasKey")));
    assertFalse(agentModels.row(0).containsKey("key_cipher"));
    assertEquals(reference, agentModels.runtime(agentModels.row(0)).get("credentialRef"));
    assertFalse(agentModels.runtime(agentModels.row(0)).containsKey("apiKey"));
  }
}
