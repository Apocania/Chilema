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
}
