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
  @Autowired BehaviorEventService behavior;
  @Autowired ProfileService profiles;
  @Autowired ProfileProjectionService projection;
  @Autowired RecommendationService recommendations;
  @Autowired PersonalizationStore personalization;
  @Autowired MemoryService memories;
  @Autowired SkillRegistry skills;
  @Autowired PreferenceProposalService preferenceProposals;
  @Autowired AgentContextService agentContext;
  @Autowired AccountService accounts;
  @Autowired MerchantOnboardingService accountOnboarding;
  @Autowired SessionService userSessions;
  @Autowired MerchantService merchantCatalog;
  @Autowired ProductSpecifications specifications;
  @Autowired DeliveryService delivery;
  @Autowired CatalogService catalog;

  @Autowired AddressController addressBook;

  @Test
  void defaultAddressSwitchAndDeletionKeepQuotedHistory() {
    long userId = newUser();
    var user = new SecurityConfig.User(userId, "address", "测试", "CONSUMER", List.of(), false);
    long original = n(addressBook.list(user).getFirst(), "id");
    long work = n(addressBook.create(user,new Requests.CreateAddress("公司","小禾","二楼",false)),"id");
    addressBook.update(user, work, new Requests.UpdateAddress("公司","小禾","三楼",true));
    assertEquals(work,n(addressBook.list(user).getFirst(),"id"));
    assertEquals("三楼",db.address(userId,work).get("detail"));
    addressBook.update(user, work, new Requests.UpdateAddress("公司","小禾","三楼",false));
    assertEquals(original,n(addressBook.list(user).getFirst(),"id"));
    addressBook.update(user, work, new Requests.UpdateAddress("公司","小禾","三楼",true));
    shop.change(userId,new Requests.CartChange(0,1011,1,"",false));
    var quote = shop.quote(userId,new Requests.Quote(work,null));
    var remaining = addressBook.delete(user,work);
    assertTrue(bool(remaining.getFirst(),"isDefault"));
    assertEquals(original,n(remaining.getFirst(),"id"));
    assertEquals(work,n(db.lockQuote(userId,s(quote,"quoteId")),"address_id"));
    assertEquals("ADDRESS_NOT_FOUND",assertThrows(ApiException.class,
        () -> shop.quote(userId,new Requests.Quote(work,null))).code);
    assertEquals("LAST_ADDRESS_REQUIRED",assertThrows(ApiException.class,
        () -> addressBook.delete(user,original)).code);
  }

  @Test
  void addressCapacityAndOwnershipAreEnforced() {
    var owner = new SecurityConfig.User(newUser(),"owner","用户","CONSUMER",List.of(),false);
    var other = new SecurityConfig.User(newUser(),"other","用户","CONSUMER",List.of(),false);
    long foreign = n(addressBook.list(other).getFirst(),"id");
    assertEquals("ADDRESS_NOT_FOUND",assertThrows(ApiException.class,
        () -> addressBook.delete(owner,foreign)).code);
    var input = new Requests.CreateAddress("家","小禾","楼下",false);
    for (int i=1;i<20;i++) addressBook.create(owner,input);
    assertEquals("ADDRESS_LIMIT",assertThrows(ApiException.class,
        () -> addressBook.create(owner,input)).code);
    assertEquals(1,addressBook.list(owner).stream().filter(a->bool(a,"isDefault")).count());
  }

  private long storeSales(long id) {
    return n(catalog.stores().stream().filter(row -> n(row,"id")==id).findFirst().orElseThrow(),"monthlySales");
  }

  @SuppressWarnings("unchecked")
  private long dishSales() {
    var products = (List<Map<String,Object>>) catalog.menu(1L,"照烧鸡腿饭").get("products");
    return n(products.getFirst(),"monthlySales");
  }

  @Test
  void paidMonthlySalesCountOrdersAndQuantitiesAndExcludeRefunds() {
    long user = newUser(), storeBefore = storeSales(1), dishBefore = dishSales();
    shop.change(user,new Requests.CartChange(0,1011,2,"",false));
    var quote = shop.quote(user,new Requests.Quote(n(db.addresses(user).getFirst(),"id"),null));
    var order = orders.place(user,id(),new Requests.PlaceOrder(s(quote,"quoteId"),n(quote,"cartVersion")));
    assertEquals(storeBefore,storeSales(1));
    orders.pay(user,s(order,"id"),id());
    assertEquals(storeBefore+1,storeSales(1));
    assertEquals(dishBefore+2,dishSales());
    orders.cancel(user,s(order,"id"),id());
    assertEquals(storeBefore,storeSales(1));
    assertEquals(dishBefore,dishSales());
  }

  private AuthRequests.Registration registration(boolean merchant) {
    return new AuthRequests.Registration(
        "auth_" + id().replace("-", "").substring(0, 16),
        "注册验收用户",
        "registration-test-password",
        merchant ? new AuthRequests.Store("注册验收店", "轻食", "注册与开店验证") : null);
  }

  private ProductSpecifications.Option specOption(String label) {
    return new ProductSpecifications.Option(UUID.randomUUID(), label);
  }

  private List<Map<String, Object>> variantRows(long product) {
    return jdbc.queryForList(
        "SELECT s.*,i.on_hand,i.reserved FROM skus s JOIN inventory i ON i.sku_id=s.id WHERE"
            + " s.product_id=? AND s.combination_key IS NOT NULL ORDER BY s.id",
        product);
  }

  private ProductSpecifications.Variant savedVariant(Map<String, Object> row, int stock) {
    return new ProductSpecifications.Variant(
        n(row, "id"),
        ProductSpecifications.values(json, row.get("spec_values")),
        n(row, "price"),
        stock,
        bool(row, "sellable"),
        (int) n(row, "on_hand"),
        n(row, "version"));
  }

  @Test
  void combinationsKeepSkuIdentityAndSoldInventoryAcrossRegenerationAndRefund() {
    long seller = n(db.userByName("merchant1"), "id"), buyer = newUser();
    long product =
        n(
            merchantCatalog.createProduct(
                seller,
                1,
                new MerchantRequests.CreateProduct(
                    "组合验收奶茶",
                    "组合及库存验收",
                    "饮品",
                    "茶",
                    "tea",
                    true,
                    "原规格",
                    500,
                    7,
                    null,
                    true,
                    List.of("茶", "乳制品"))),
            "id");
    try {
      var sizes =
          new ProductSpecifications.Group("PORTION", List.of(specOption("中杯"), specOption("大杯")));
      var sugars =
          new ProductSpecifications.Group("SWEETNESS", List.of(specOption("无糖"), specOption("半糖")));
      var initial = new ArrayList<ProductSpecifications.Variant>();
      for (var size : sizes.options())
        for (var sugar : sugars.options())
          initial.add(
              new ProductSpecifications.Variant(
                  null,
                  Map.of("PORTION", size.id().toString(), "SWEETNESS", sugar.id().toString()),
                  1500,
                  4,
                  true,
                  null,
                  null));
      specifications.update(
          seller, 1, product, new ProductSpecifications.Update(0, List.of(sizes, sugars), initial));
      var before = variantRows(product);
      assertEquals(4, before.size());
      assertEquals(1500, n(behavior.productEvidence(product), "catalogPrice"));
      assertEquals(
          0,
          jdbc.queryForObject(
              "SELECT COUNT(*) FROM skus WHERE product_id=? AND combination_key IS NULL AND"
                  + " sellable=TRUE",
              Integer.class,
              product));
      var cart = shop.cart(buyer);
      shop.change(
          buyer, new Requests.CartChange(n(cart, "version"), n(before.get(0), "id"), 1, "", false));
      shop.change(
          buyer,
          new Requests.CartChange(
              n(shop.cart(buyer), "version"), n(before.get(1), "id"), 1, "", false));
      var quote =
          shop.quote(buyer, new Requests.Quote(n(db.addresses(buyer).getFirst(), "id"), null));
      var order =
          orders.place(
              buyer,
              id(),
              new Requests.PlaceOrder(s(quote, "quoteId"), n(shop.cart(buyer), "version")));
      var paid = orders.pay(buyer, s(order, "id"), id());
      String snapshot = json.write(paid.get("snapshot"));
      assertEquals(2, json.items(json.read(snapshot)).size());
      var renamed =
          new ProductSpecifications.Group(
              "PORTION",
              List.of(
                  new ProductSpecifications.Option(sizes.options().get(0).id(), "标准杯"),
                  sizes.options().get(1)));
      specifications.update(
          seller,
          1,
          product,
          new ProductSpecifications.Update(
              1,
              List.of(renamed, sugars),
              before.stream().map(row -> savedVariant(row, 4)).toList()));
      var after = variantRows(product);
      assertEquals(
          before.stream().map(row -> n(row, "id")).toList(),
          after.stream().map(row -> n(row, "id")).toList());
      assertEquals(3, n(after.get(0), "on_hand")); // A stale editor must not restore the sold unit.
      assertEquals(3, n(after.get(1), "on_hand"));
      assertEquals(snapshot, json.write(orders.get(buyer, s(order, "id")).get("snapshot")));
      orders.cancel(buyer, s(order, "id"), id());
      assertEquals(50000, db.balance(buyer));
      assertEquals(4, n(variantRows(product).getFirst(), "on_hand"));
      projection.project(buyer);
      assertEquals(
          0,
          jdbc.queryForObject(
              "SELECT COUNT(*) FROM profile_features WHERE user_id=? AND feature_key='SPICE' AND"
                  + " active=TRUE",
              Integer.class,
              buyer));
    } finally {
      jdbc.update("UPDATE products SET active=FALSE WHERE id=?", product);
      catalog.evictMenu(1);
    }
  }

  @Test
  void specificationChangesRollbackWhenStockIsReservedOrConfigurationIsStale() {
    long seller = n(db.userByName("merchant1"), "id"), buyer = newUser();
    long product =
        n(
            merchantCatalog.createProduct(
                seller,
                1,
                new MerchantRequests.CreateProduct(
                    "规格竞争验收饭",
                    "预占与配置竞争",
                    "测试",
                    "",
                    "rice",
                    true,
                    "标准份",
                    2200,
                    2,
                    null,
                    true,
                    List.of("大米"))),
            "id");
    String orderId = null;
    try {
      var option = specOption("微辣");
      var groups = List.of(new ProductSpecifications.Group("SPICE", List.of(option)));
      var initial =
          new ProductSpecifications.Variant(
              null, Map.of("SPICE", option.id().toString()), 2200, 2, true, null, null);
      specifications.update(
          seller, 1, product, new ProductSpecifications.Update(0, groups, List.of(initial)));
      var row = variantRows(product).getFirst();
      shop.change(
          buyer,
          new Requests.CartChange(n(shop.cart(buyer), "version"), n(row, "id"), 1, "", false));
      var quote =
          shop.quote(buyer, new Requests.Quote(n(db.addresses(buyer).getFirst(), "id"), null));
      orderId =
          s(
              orders.place(
                  buyer,
                  id(),
                  new Requests.PlaceOrder(s(quote, "quoteId"), n(shop.cart(buyer), "version"))),
              "id");
      assertEquals(
          "INVENTORY_BELOW_RESERVED",
          assertThrows(
                  ApiException.class,
                  () ->
                      specifications.update(
                          seller,
                          1,
                          product,
                          new ProductSpecifications.Update(
                              1, groups, List.of(savedVariant(row, 0)))))
              .code);
      assertEquals(1, n(db.product(product), "spec_version"));
      assertEquals(2, n(variantRows(product).getFirst(), "on_hand"));
      assertEquals(
          "SPECIFICATION_CHANGED",
          assertThrows(
                  ApiException.class,
                  () ->
                      specifications.update(
                          seller,
                          1,
                          product,
                          new ProductSpecifications.Update(
                              0, groups, List.of(savedVariant(row, 2)))))
              .code);
      assertEquals(
          "DUPLICATE_VARIANT",
          assertThrows(
                  ApiException.class,
                  () ->
                      specifications.update(
                          seller,
                          1,
                          product,
                          new ProductSpecifications.Update(
                              1, groups, List.of(savedVariant(row, 2), savedVariant(row, 2)))))
              .code);
      assertEquals(
          "STORE_FORBIDDEN",
          assertThrows(
                  ApiException.class,
                  () ->
                      specifications.update(
                          buyer,
                          1,
                          product,
                          new ProductSpecifications.Update(
                              1, groups, List.of(savedVariant(row, 2)))))
              .code);
    } finally {
      if (orderId != null) orders.cancel(buyer, orderId, id());
      jdbc.update("UPDATE products SET active=FALSE WHERE id=?", product);
      catalog.evictMenu(1);
    }
  }

  @Test
  void concurrentRegistrationCreatesOneCompleteAccountAndOneOpeningCredit() throws Exception {
    var input = registration(false);
    String encoded = accounts.encode(input.password());
    var gate = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var attempts =
          java.util.stream.IntStream.range(0, 2)
              .mapToObj(
                  i ->
                      pool.submit(
                          () -> {
                            gate.await();
                            try {
                              return accounts.register(input, encoded);
                            } catch (org.springframework.dao.DuplicateKeyException expected) {
                              return 0L;
                            }
                          }))
              .toList();
      gate.countDown();
      int successes = 0;
      for (var attempt : attempts) if (attempt.get(15, TimeUnit.SECONDS) > 0) successes++;
      assertEquals(1, successes);
    }
    long user = n(db.userByName(input.username()), "id");
    assertEquals(50000, db.balance(user));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM wallet_ledger WHERE user_id=? AND business_type='OPENING'",
            Integer.class,
            user));
    assertEquals(
        1, jdbc.queryForObject("SELECT COUNT(*) FROM carts WHERE user_id=?", Integer.class, user));
    assertEquals(1, db.addresses(user).size());
    assertTrue(encoder.matches(input.password(), s(db.account(user), "password_hash")));
  }

  @Test
  void registrationWalletFailureRollsBackTheAccountAndAllowsTheSameNameAgain() {
    var input = registration(false);
    String encoded = accounts.encode(input.password());
    jdbc.execute(
        "CREATE TRIGGER auth_wallet_rollback BEFORE INSERT ON wallet_accounts FOR EACH ROW BEGIN IF"
            + " EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND username='"
            + input.username()
            + "') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='account initialization fault'; END"
            + " IF; END");
    try {
      assertThrows(
          org.springframework.dao.DataAccessException.class,
          () -> accounts.register(input, encoded));
      assertNull(db.userByName(input.username()));
    } finally {
      jdbc.execute("DROP TRIGGER auth_wallet_rollback");
    }
    long user = accounts.register(input, encoded);
    assertEquals(50000, db.balance(user));
  }

  @Test
  void concurrentOnboardingKeepsTheSameAccountAndRevokesPreviousCredentialsOnce() throws Exception {
    var input = registration(false);
    long user = accounts.register(input, accounts.encode(input.password()));
    var previous = userSessions.issue(user, null, false);
    var request =
        new AuthRequests.Onboarding(
            input.password(), new AuthRequests.Store("用户开通店", "家常菜", "保留用户数据"));
    var gate = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var calls =
          java.util.stream.IntStream.range(0, 2)
              .mapToObj(
                  i ->
                      pool.submit(
                          () -> {
                            gate.await();
                            return accountOnboarding.open(user, request);
                          }))
              .toList();
      gate.countDown();
      int created = 0;
      for (var call : calls) if (call.get(15, TimeUnit.SECONDS).created()) created++;
      assertEquals(1, created);
      assertEquals(List.of(db.merchantStoreIds(user).getFirst()), db.merchantStoreIds(user));
      assertEquals("MERCHANT", s(db.user(user), "role"));
      assertNull(db.sessionUser(hash(previous.token())));
      var current = userSessions.issue(user, null, false);
      assertFalse(accountOnboarding.open(user, request).created());
      assertNotNull(db.sessionUser(hash(current.token())));
      assertEquals(50000, db.balance(user));
      assertEquals(
          1,
          jdbc.queryForObject(
              "SELECT COUNT(*) FROM wallet_ledger WHERE user_id=? AND business_type='OPENING'",
              Integer.class,
              user));
    } finally {
      cleanupRegisteredStores(user);
    }
  }

  @Test
  void registeredMerchantStartsClosedAndCanOpenAfterAddingActualStock() {
    var input = registration(true);
    long user = accounts.register(input, accounts.encode(input.password()));
    long store = db.merchantStoreIds(user).getFirst();
    var settings =
        new MerchantRequests.UpdateStore(
            "注册验收店", "轻食", "注册与开店验证", true, 300, 200, 0, 0, 0, 25, "MERCHANT", null);
    try {
      assertFalse(bool(db.store(store), "is_open"));
      assertEquals("MERCHANT", s(db.store(store), "fulfillment_mode"));
      assertEquals(
          "STORE_NOT_READY",
          assertThrows(ApiException.class, () -> merchantCatalog.updateStore(user, store, settings))
              .code);
      merchantCatalog.createProduct(
          user,
          store,
          new MerchantRequests.CreateProduct(
              "开店验证饭", "测试用餐品", "轻食", "不辣", "rice", true, "标准份", 2200, 5, 0, true, List.of("大米")));
      merchantCatalog.updateStore(user, store, settings);
      assertTrue(bool(db.store(store), "is_open"));
    } finally {
      cleanupRegisteredStores(user);
    }
  }

  private void cleanupRegisteredStores(long user) {
    for (long store : db.merchantStoreIds(user)) {
      jdbc.update(
          "DELETE i FROM inventory i JOIN skus s ON i.sku_id=s.id JOIN products p ON"
              + " s.product_id=p.id WHERE p.store_id=?",
          store);
      jdbc.update(
          "DELETE s FROM skus s JOIN products p ON s.product_id=p.id WHERE p.store_id=?", store);
      jdbc.update("DELETE FROM products WHERE store_id=?", store);
      jdbc.update("DELETE FROM merchant_audit_logs WHERE store_id=?", store);
      jdbc.update("DELETE FROM merchant_stores WHERE store_id=?", store);
      jdbc.update("DELETE FROM stores WHERE id=?", store);
    }
  }

  @Test
  void profileProjectionLockDoesNotBlockALiveTaskHeartbeat() {
    long user = newUser();
    var run = agentTask(user);
    var pool = Executors.newSingleThreadExecutor();
    try {
      tx.executeWithoutResult(
          status -> {
            personalization.state(user, true);
            // A projection may hold this row while a task owns its run row. Heartbeats only read
            // the control revision; waiting for a profile write lock would invert the lock order.
            var heartbeat =
                pool.submit(() -> agentRuns.heartbeat(s(run, "id"), n(run, "leaseVersion")));
            assertTrue(
                bool(assertDoesNotThrow(() -> heartbeat.get(5, TimeUnit.SECONDS)), "active"));
          });
    } finally {
      pool.shutdownNow();
      agentRuns.cancel(user, s(run, "conversationId"));
    }
  }

  @Test
  void behaviorUsesCatalogEvidenceAndDeduplicatesBeforePublishing() {
    long user = newUser();
    var event =
        new Requests.Behavior(
            UUID.randomUUID(), "CLICK", 201, id(), 0, "home", 1, java.time.Instant.now());
    assertEquals(1, behavior.collect(user, new Requests.BehaviorBatch(List.of(event, event))));
    var stored =
        jdbc.queryForMap(
            "SELECT * FROM behavior_events WHERE event_id=?", event.eventId().toString());
    assertEquals(user, n(stored, "user_id"));
    var context = json.read(s(stored, "context"));
    assertEquals("能量碗", context.get("category"));
    assertEquals(2, n(context, "storeId"));
    assertTrue(bool(context, "ingredientsKnown"));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM outbox_events WHERE id=?",
            Integer.class,
            event.eventId().toString()));
    assertEquals(0, behavior.collect(user, new Requests.BehaviorBatch(List.of(event))));
  }

  @Test
  void tasteMatchingIsDelegatedWhileIngredientExclusionsRemainEnforced() {
    long user = newUser();
    var run = agentTask(user);
    agentResult(
        run,
        "set_meal_constraints",
        map(
            "maxSpiceLevel",
            0,
            "excludedIngredients",
            List.of(),
            "mealPeriod",
            "LUNCH",
            "latestArrivalAt",
            null));
    var arguments =
        map(
            "items",
            List.of(map("skuId", 1031, "quantity", 1, "note", "")),
            "addressId",
            n(db.addresses(user).getFirst(), "id"),
            "couponId",
            null);
    var refusal =
        agentTools.execute(
            s(run, "id"),
            new AgentRequests.Tool(n(run, "leaseVersion"), id(), "quote_selection", arguments));
    assertEquals("SUCCEEDED", refusal.get("outcome"));
    agentResult(
        run,
        "set_meal_constraints",
        map(
            "maxSpiceLevel",
            0,
            "excludedIngredients",
            List.of("辣椒"),
            "mealPeriod",
            "LUNCH",
            "latestArrivalAt",
            null));
    refusal =
        agentTools.execute(
            s(run, "id"),
            new AgentRequests.Tool(n(run, "leaseVersion"), id(), "quote_selection", arguments));
    assertEquals("DIETARY_CONFLICT", ((Map<?, ?>) refusal.get("result")).get("code"));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM agent_drafts WHERE run_id=?", Integer.class, s(run, "id")));
    jdbc.update("UPDATE products SET ingredients_known=FALSE WHERE id=103");
    try {
      refusal =
          agentTools.execute(
              s(run, "id"),
              new AgentRequests.Tool(n(run, "leaseVersion"), id(), "quote_selection", arguments));
      assertEquals("ATTRIBUTE_UNKNOWN", ((Map<?, ?>) refusal.get("result")).get("code"));
    } finally {
      jdbc.update("UPDATE products SET ingredients_known=TRUE WHERE id=103");
    }
    agentRuns.cancel(user, s(run, "conversationId"));
  }

  @Test
  @SuppressWarnings("unchecked")
  void fixedCandidatesChangeOrderWithAnExplicitProfileAndOtherUsersStayNeutral() {
    long user = newUser(), other = newUser();
    var before =
        (List<Map<String, Object>>)
            recommendations.recommend(user, Map.of(), "", 6).get("candidates");
    var profile =
        profiles.patch(
            user,
            new ProfileRequests.Patch(
                0, new ProfileRequests.Feature("CATEGORY", "轻食", "ALL"), null, null));
    var after =
        (List<Map<String, Object>>)
            recommendations.recommend(user, Map.of(), "", 6).get("candidates");
    assertNotEquals("轻食", before.getFirst().get("category"));
    assertEquals("轻食", after.getFirst().get("category"));
    assertFalse(((List<?>) after.getFirst().get("reasons")).isEmpty());
    assertTrue(((List<?>) profiles.view(other).get("features")).isEmpty());
    var feature = ((List<Map<String, Object>>) profile.get("features")).getFirst();
    assertEquals(
        404,
        assertThrows(ApiException.class, () -> profiles.forget(other, s(feature, "id"), 0)).status);
  }

  @Test
  @SuppressWarnings("unchecked")
  void replayCannotRebuildAForgottenFeatureAndNewLearningRequiresExplicitReenable() {
    long user = newUser();
    for (int i = 0; i < 3; i++) {
      var event =
          new Requests.Behavior(
              UUID.randomUUID(),
              "CLICK",
              201,
              id(),
              0,
              "home",
              1,
              java.time.Instant.now().minusSeconds(i * 70L));
      behavior.collect(user, new Requests.BehaviorBatch(List.of(event)));
    }
    projection.project(user);
    projection.project(user);
    var feature =
        personalization.one(
            "SELECT * FROM profile_features WHERE user_id=? AND feature_key='CATEGORY' AND"
                + " feature_value='轻食' AND scene='ALL'",
            user);
    assertEquals(3, n(feature, "evidence_count"));
    profiles.forget(user, s(feature, "id"), 0);
    projection.project(user);
    assertEquals(
        0,
        personalization
            .list(
                "SELECT id FROM profile_features WHERE user_id=? AND feature_key='CATEGORY' AND"
                    + " feature_value='轻食' AND active=TRUE",
                user)
            .size());
    var event =
        new Requests.Behavior(
            UUID.randomUUID(), "CLICK", 201, id(), 0, "home", 2800, java.time.Instant.now());
    behavior.collect(user, new Requests.BehaviorBatch(List.of(event)));
    projection.project(user);
    assertEquals(
        0,
        personalization
            .list(
                "SELECT id FROM profile_features WHERE user_id=? AND feature_key='CATEGORY' AND"
                    + " feature_value='轻食' AND active=TRUE",
                user)
            .size());
    profiles.relearn(user, new ProfileRequests.Relearn(1, "CATEGORY", "轻食", "ALL"));
    behavior.collect(
        user,
        new Requests.BehaviorBatch(
            List.of(
                new Requests.Behavior(
                    UUID.randomUUID(),
                    "CLICK",
                    201,
                    id(),
                    0,
                    "home",
                    2800,
                    java.time.Instant.now()))));
    projection.project(user);
    feature =
        personalization.one(
            "SELECT * FROM profile_features WHERE user_id=? AND feature_key='CATEGORY' AND"
                + " feature_value='轻食' AND scene='ALL'",
            user);
    assertEquals(1, n(feature, "evidence_count"));
  }

  @Test
  void changingProfileFencesOldWorkersAndDoesNotReuseOldConversationText() {
    long user = newUser();
    var run = agentTask(user);
    profiles.patch(
        user,
        new ProfileRequests.Patch(
            0, new ProfileRequests.Feature("SPICE_MAX", "0", "ALL"), null, null));
    assertEquals("CANCELLED", agentRunsRow(s(run, "id")).get("state"));
    assertThrows(
        ApiException.class, () -> agentRuns.heartbeat(s(run, "id"), n(run, "leaseVersion")));
    agentRuns.message(
        user, s(run, "conversationId"), new AgentRequests.Message("现在按新要求推荐", id(), null));
    @SuppressWarnings("unchecked")
    var next = (Map<String, Object>) agentRuns.claim().get("run");
    assertEquals(1, n(next, "profileRevision"));
    @SuppressWarnings("unchecked")
    var messages = (List<Map<String, Object>>) next.get("state");
    assertEquals(1, messages.size());
    assertEquals("现在按新要求推荐", messages.getFirst().get("content"));
    agentRuns.cancel(user, s(run, "conversationId"));
  }

  @Test
  @SuppressWarnings("unchecked")
  void durableMemoryIsRecalledAcrossConversationsAndUsedByTheRecommendationTool() {
    long user = newUser(), other = newUser();
    profiles.patch(
        user,
        new ProfileRequests.Patch(
            0, new ProfileRequests.Feature("CATEGORY", "轻食", "ALL"), null, null));
    var remembered = memories.recall(user, "ALL", "轻食", "PREFERENCE");
    assertEquals(1, remembered.size());
    String memoryId = s(remembered.getFirst(), "id");
    assertEquals(
        404,
        assertThrows(ApiException.class, () -> memories.resolve(other, List.of(memoryId))).status);
    var run = agentTask(user);
    var recalled =
        agentResult(
            run, "read_relevant_memory", map("scene", "ALL", "query", "轻食", "kind", "PREFERENCE"));
    var items = (List<Map<String, Object>>) recalled.get("memories");
    assertEquals(memoryId, s(items.getFirst(), "id"));
    var result =
        agentResult(
            run, "recommend_menu", map("query", "", "limit", 6, "memoryIds", List.of(memoryId)));
    assertEquals(List.of(memoryId), result.get("appliedMemoryIds"));
    assertFalse(
        ((List<?>) ((Map<?, ?>) result.get("effectiveQuery")).get("memoryHints")).isEmpty());
    assertEquals(
        "轻食", ((List<Map<String, Object>>) result.get("candidates")).getFirst().get("category"));
    agentRuns.cancel(user, s(run, "conversationId"));
  }

  @Test
  void forgettingAnEpisodeAndResettingLearningCannotRecreateOldOrderMemories() {
    long user = newUser();
    var order = create(user, 2011);
    orders.pay(user, s(order, "id"), id());
    projection.project(user);
    var episode =
        memories.list(user).stream()
            .filter(m -> "SELECTION_EPISODE".equals(s(m, "kind")))
            .findFirst()
            .orElseThrow();
    profiles.forgetMemory(user, s(episode, "id"), 0);
    projection.project(user);
    assertTrue(
        memories.list(user).stream().noneMatch(m -> "SELECTION_EPISODE".equals(s(m, "kind"))));
    assertEquals("PAID", orders.get(user, s(order, "id")).get("paymentState"));
    profiles.reset(user, 1);
    projection.project(user);
    assertTrue(memories.list(user).isEmpty());
    assertTrue(personalization.features(user).isEmpty());
    orders.cancel(user, s(order, "id"), id());
    projection.project(user);
    assertTrue(memories.list(user).isEmpty());
  }

  @Test
  void refundRemovesPaidOrderEvidenceWithoutDoubleCountingItsPaymentEvent() {
    long user = newUser();
    var order = create(user, 2011);
    orders.pay(user, s(order, "id"), id());
    projection.project(user);
    projection.project(user);
    assertEquals(
        1, memories.list(user).stream().filter(m -> "ORDER".equals(s(m, "sourceType"))).count());
    assertTrue(
        personalization
                .list(
                    "SELECT e.* FROM profile_feature_evidence e JOIN profile_features f ON"
                        + " f.id=e.feature_id WHERE f.user_id=? AND e.source_type='ORDER'",
                    user)
                .size()
            > 0);
    orders.cancel(user, s(order, "id"), id());
    projection.project(user);
    assertEquals(
        0, memories.list(user).stream().filter(m -> "ORDER".equals(s(m, "sourceType"))).count());
    assertEquals(
        0,
        personalization
            .list(
                "SELECT e.* FROM profile_feature_evidence e JOIN profile_features f ON"
                    + " f.id=e.feature_id WHERE f.user_id=? AND e.source_type='ORDER' AND"
                    + " f.active=TRUE",
                user)
            .size());
  }

  @Test
  @SuppressWarnings("unchecked")
  void skillsLoadOnlyOnDemandAndRequiredMethodsDoNotGrantNewTools() {
    long user = newUser();
    var run = agentTask(user, false);
    var context = agentContext.current(s(run, "id"), n(run, "leaseVersion"));
    var catalog = (List<Map<String, Object>>) context.get("skills");
    assertEquals(2, catalog.size());
    assertTrue(catalog.stream().noneMatch(s -> s.containsKey("instructions")));
    agentResult(run, "get_store_menu", map("storeId", 1));
    assertEquals(
        0,
        personalization
            .list("SELECT * FROM agent_skill_loads WHERE run_id=?", s(run, "id"))
            .size());
    var args =
        map(
            "items",
            List.of(map("skuId", 1011, "quantity", 1, "note", "")),
            "addressId",
            n(db.addresses(user).getFirst(), "id"),
            "couponId",
            null);
    var rejected =
        agentTools.execute(
            s(run, "id"),
            new AgentRequests.Tool(n(run, "leaseVersion"), id(), "quote_selection", args));
    assertEquals("SKILL_REQUIRED", ((Map<?, ?>) rejected.get("result")).get("code"));
    var loaded =
        agentResult(run, "load_skill", map("skillId", "meal-selection", "purpose", "比较本次午餐"));
    assertTrue(s(loaded, "instructions").contains("选餐比较方法"));
    agentResult(run, "quote_selection", args);
    assertEquals(
        List.of("meal-selection"),
        personalization
            .list("SELECT skill_id FROM agent_skill_loads WHERE run_id=?", s(run, "id"))
            .stream()
            .map(s -> s(s, "skill_id"))
            .toList());
    var forbidden =
        agentTools.execute(
            s(run, "id"),
            new AgentRequests.Tool(n(run, "leaseVersion"), id(), "pay_wallet", Map.of()));
    assertEquals("INVALID_TOOL", ((Map<?, ?>) forbidden.get("result")).get("code"));
    jdbc.update(
        "UPDATE agent_skill_loads SET content_hash=? WHERE run_id=?", "0".repeat(64), s(run, "id"));
    assertEquals(
        "SKILL_VERSION_CHANGED",
        assertThrows(
                ApiException.class,
                () -> agentContext.current(s(run, "id"), n(run, "leaseVersion")))
            .code);
    agentRuns.cancel(user, s(run, "conversationId"));
  }

  @Test
  @SuppressWarnings("unchecked")
  void proposalsNeedHumanConfirmationAndIdempotentReplayCannotRestoreAForgottenPreference() {
    long user = newUser(), other = newUser();
    var run = agentTask(user, false);
    var proposal =
        agentResult(
            run, "propose_preference", map("key", "CATEGORY", "value", "轻食", "scene", "ALL"));
    assertEquals("PENDING", proposal.get("status"));
    assertTrue(personalization.features(user).isEmpty());
    assertTrue(memories.list(user).isEmpty());
    assertEquals(
        404,
        assertThrows(
                ApiException.class,
                () ->
                    preferenceProposals.confirm(other, s(proposal, "id"), 0, "confirm-proposal-1"))
            .status);
    preferenceProposals.confirm(user, s(proposal, "id"), 0, "confirm-proposal-1");
    preferenceProposals.confirm(user, s(proposal, "id"), 0, "confirm-proposal-1");
    assertEquals(1, n(personalization.state(user, false), "control_revision"));
    var feature = personalization.features(user).getFirst();
    assertEquals("EXPLICIT", feature.get("source_type"));
    assertEquals(
        "PROPOSAL",
        personalization
            .list("SELECT * FROM profile_feature_evidence WHERE feature_id=?", s(feature, "id"))
            .getFirst()
            .get("source_type"));
    profiles.forget(user, s(feature, "id"), 1);
    preferenceProposals.confirm(user, s(proposal, "id"), 0, "confirm-proposal-1");
    assertTrue(personalization.features(user).isEmpty());
    assertTrue(memories.list(user).isEmpty());
    assertEquals(2, n(personalization.state(user, false), "control_revision"));
  }

  @Test
  void expiredAndStalePreferenceProposalsCannotChangeTheProfile() {
    long user = newUser();
    var run = agentTask(user, false);
    var proposal =
        agentResult(
            run, "propose_preference", map("key", "SPICE_MAX", "value", "0", "scene", "ALL"));
    jdbc.update(
        "UPDATE preference_proposals SET expires_at=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 SECOND)"
            + " WHERE id=?",
        s(proposal, "id"));
    assertEquals(
        "PROPOSAL_EXPIRED",
        assertThrows(
                ApiException.class,
                () -> preferenceProposals.confirm(user, s(proposal, "id"), 0, "confirm-expired"))
            .code);
    assertTrue(personalization.features(user).isEmpty());
    agentRuns.cancel(user, s(run, "conversationId"));
    long second = newUser();
    var current = agentTask(second, false);
    var stale =
        agentResult(
            current, "propose_preference", map("key", "CATEGORY", "value", "轻食", "scene", "ALL"));
    profiles.patch(
        second,
        new ProfileRequests.Patch(
            0, new ProfileRequests.Feature("PRICE_MAX", "3000", "ALL"), null, null));
    assertEquals(
        "PROPOSAL_NOT_ACTIVE",
        assertThrows(
                ApiException.class,
                () -> preferenceProposals.confirm(second, s(stale, "id"), 0, "confirm-stale"))
            .code);
    assertTrue(
        personalization.features(second).stream()
            .noneMatch(f -> "CATEGORY".equals(s(f, "feature_key"))));
  }

  @Test
  @SuppressWarnings("unchecked")
  void defaultRiderHandoffsKeepOneOwnerAcrossRetriesAndAgentCheckout() throws Exception {
    var registration = registration(true);
    long seller = accounts.register(registration, accounts.encode(registration.password()));
    long store = db.merchantStoreIds(seller).getFirst();
    long buyer = newUser(), a = newUser(), b = newUser();
    merchantCatalog.createProduct(
        seller,
        store,
        new MerchantRequests.CreateProduct(
            "交接奶茶",
            "取餐核对",
            "饮品",
            "",
            "tea",
            true,
            "大杯 · 半糖 · 少冰",
            800,
            10,
            null,
            true,
            List.of("茶")));
    long sku = n(db.merchantCatalog(store).getFirst(), "sku_id");
    var settings =
        new MerchantRequests.UpdateStore(
            "骑手验收店", "饮品", "取餐核对", true, 0, 0, 0, 0, 0, 20, "MERCHANT", "tea");
    merchantCatalog.updateStore(seller, store, settings);
    assertEquals("RIDER", db.store(store).get("delivery_mode"));
    assertEquals("门店取餐柜台", db.store(store).get("pickup_point"));
    try {
      assertTrue(delivery.enroll(a, "test-password"));
      assertFalse(delivery.enroll(a, "test-password"));
      assertTrue(userSessions.view(a).canDeliver());
      delivery.enroll(b, "test-password");
      delivery.availability(a, true);
      delivery.availability(b, true);

      String manual = s(create(buyer, sku), "id");
      orders.pay(buyer, manual, id());
      var card = agentCard(buyer, sku);
      var agentOrder =
          agentCheckout.checkout(buyer, s(card, "cardId"), n(card, "cardRevision"), id());
      String agent = s(agentOrder, "id");
      assertEquals("RIDER", agentOrder.get("deliveryMode"));
      var wallet = db.balance(buyer);
      merchantCatalog.deliverySettings(
          seller, store, "RIDER", "东门三号窗", n(db.store(store), "version"));
      for (String order : List.of(manual, agent)) {
        fulfillment.consume(map("eventId", id(), "type", "order.paid", "orderId", order));
        assertNull(db.orderById(order).get("next_run_at"));
        assertEquals("NOT_STARTED", s(db.orderById(order), "fulfillment_state"));
        assertNull(db.orderById(order).get("task_id"));
        assertThrows(ApiException.class, () -> merchantCatalog.dispatchOrder(seller, store, order));
        merchantCatalog.acceptOrder(seller, store, order);
        merchantCatalog.prepareOrder(seller, store, order);
        merchantCatalog.dispatchOrder(seller, store, order);
        merchantCatalog.dispatchOrder(seller, store, order);
        fulfillment.advance(order);
        assertEquals("READY_FOR_PICKUP", s(db.orderById(order), "fulfillment_state"));
      }
      assertEquals(2, merchantCatalog.orders(seller, store, "ACTIVE").size());
      assertTrue(merchantCatalog.orders(seller, store, "PENDING_ACCEPT").isEmpty());
      var paidAgain = orders.pay(buyer, manual, id());
      assertEquals("OPEN", ((Map<?, ?>) paidAgain.get("deliverySummary")).get("status"));
      String first = s(db.orderById(manual), "task_id"), second = s(db.orderById(agent), "task_id");
      var lobby = (List<Map<String, Object>>) delivery.page(a, false, null).get("items");
      var listed = lobby.stream().filter(t -> first.equals(t.get("id"))).findFirst().orElseThrow();
      var publicFields = Set.of("id", "shortId", "version", "status", "storeName", "storeImage",
          "pickupPoint", "itemKinds", "totalQuantity", "deliveryFee", "etaMinutes",
          "createdAt", "claimedAt", "pickedUpAt", "deliveredAt", "durationMinutes");
      assertEquals(publicFields, listed.keySet());
      assertEquals(first.substring(0, 8).toUpperCase(Locale.ROOT), listed.get("shortId"));
      assertEquals("tea", listed.get("storeImage"));
      assertEquals(1, n(listed, "totalQuantity"));
      assertEquals(20, n(listed, "etaMinutes"));
      assertEquals(0, n(listed, "deliveryFee"));
      assertNull(listed.get("durationMinutes"));
      assertTrue(n(delivery.profile(a), "openHallCount") >= 2);
      assertFalse(listed.containsKey("address"));
      assertFalse(listed.containsKey("items"));
      assertEquals("门店取餐柜台", listed.get("pickupPoint"));

      long winner;
      try (var pool = Executors.newFixedThreadPool(2)) {
        var gate = new CountDownLatch(1);
        var candidates = List.of(a, b);
        var results =
            candidates.stream()
                .map(
                    r ->
                        pool.submit(
                            () -> {
                              gate.await();
                              try {
                                delivery.act(r, first, DeliveryService.Action.CLAIM, 1, null, id());
                                return r;
                              } catch (ApiException conflict) {
                                assertEquals(409, conflict.status);
                                return 0L;
                              }
                            }))
                .toList();
        gate.countDown();
        long left = results.get(0).get(10, TimeUnit.SECONDS),
            right = results.get(1).get(10, TimeUnit.SECONDS);
        assertTrue((left == 0) != (right == 0));
        winner = left + right;
      }
      long other = winner == a ? b : a;
      assertEquals(
          "RIDER_BUSY",
          assertThrows(
                  ApiException.class,
                  () -> delivery.act(winner, second, DeliveryService.Action.CLAIM, 1, null, id()))
              .code);
      delivery.act(winner, first, DeliveryService.Action.RELEASE, 2, "暂时离开", id());
      assertNull(delivery.current(winner).get("task"));
      delivery.act(other, first, DeliveryService.Action.CLAIM, 3, null, id());
      assertThrows(
          ApiException.class,
          () -> delivery.act(winner, first, DeliveryService.Action.PICKUP, 4, null, id()));
      var active = (Map<String, Object>) delivery.current(other).get("task");
      assertEquals(
          "大杯 · 半糖 · 少冰",
          ((List<Map<String, Object>>) active.get("items")).getFirst().get("skuName"));
      assertEquals("tea", ((List<Map<String, Object>>) active.get("items")).getFirst().get("image"));
      var assignedEvents = (List<Map<String, Object>>) active.get("events");
      assertEquals(List.of("DISPATCH", "CLAIM", "RELEASE", "CLAIM"),
          assignedEvents.stream().map(e -> s(e, "action")).toList());
      assertEquals(Set.of("action", "fromStatus", "toStatus", "note", "at"),
          assignedEvents.getLast().keySet());
      assertEquals("ASSIGNED", assignedEvents.getLast().get("toStatus"));
      assertNotNull(assignedEvents.getLast().get("at"));
      String pickupKey = id();
      var receipt = delivery.act(other, first, DeliveryService.Action.PICKUP, 4, null, pickupKey);
      assertEquals(
          json.canonical(receipt),
          json.canonical(
              delivery.act(other, first, DeliveryService.Action.PICKUP, 4, null, pickupKey)));
      assertEquals(
          json.canonical(receipt),
          json.canonical(orders.operation(other, "RIDER_PICKUP", pickupKey)));
      delivery.act(other, first, DeliveryService.Action.ISSUE, 5, "收件人稍后到", id());
      assertEquals(true, ((Map<?, ?>) orders.get(buyer, manual).get("deliverySummary")).get("hasIssue"));
      assertThrows(
          ApiException.class,
          () -> delivery.act(other, first, DeliveryService.Action.DELIVER, 6, null, id()));
      assertThrows(
          ApiException.class, () -> delivery.resolve(winner, store, manual, first, 6, "已联系", id()));
      delivery.resolve(seller, store, manual, first, 6, "已联系", id());
      var resolved = (Map<String, Object>) delivery.current(other).get("task");
      var events = (List<Map<String, Object>>) resolved.get("events");
      assertEquals("RESOLVE", events.getLast().get("action"));
      assertEquals("已联系", events.getLast().get("note"));
      delivery.act(other, first, DeliveryService.Action.DELIVER, 7, null, id());
      assertNull(delivery.current(other).get("task"));
      var delivered = orders.get(buyer, manual);
      assertEquals("COMPLETED", s(delivered, "fulfillmentState"));
      var history = ((List<Map<String, Object>>) delivered.get("history")).stream()
          .map(event -> s(event, "state")).toList();
      assertEquals(List.of("PENDING_PAYMENT","PAID","ACCEPTED","PREPARING","READY_FOR_PICKUP",
          "RIDER_ASSIGNED","RIDER_RELEASED","RIDER_ASSIGNED","DELIVERING","DELIVERY_ISSUE",
          "DELIVERY_RESOLVED","COMPLETED"), history);
      delivery.act(other, second, DeliveryService.Action.CLAIM, 1, null, id());
      delivery.act(other, second, DeliveryService.Action.PICKUP, 2, null, id());
      delivery.act(other, second, DeliveryService.Action.DELIVER, 3, null, id());
      assertEquals(
          "COMPLETED",
          ((Map<?, ?>) agentCards.view(buyer, s(card, "cardId")).get("order"))
              .get("fulfillmentState"));
      assertEquals(wallet, db.balance(buyer));
      var completed = delivery.profile(other);
      assertEquals(2, n(completed, "totalDeliveredCount"));
      assertTrue(n(completed, "todayDeliveredCount") >= 1);
      assertTrue(n(completed, "avgDeliveryMinutes") >= 0);
      // Put one delivery on each side of the Shanghai date boundary in the disposable test DB.
      var zone = java.time.ZoneId.of("Asia/Shanghai");
      var midnight = java.time.LocalDate.now(zone).atStartOfDay(zone)
          .withZoneSameInstant(java.time.ZoneOffset.UTC).toLocalDateTime();
      String timing = "UPDATE delivery_tasks SET claimed_at=?,delivered_at=? WHERE id=?";
      jdbc.update(timing, midnight.minusSeconds(1).minusMinutes(16), midnight.minusSeconds(1), first);
      jdbc.update(timing, midnight.minusMinutes(12), midnight, second);
      var stats = delivery.profile(other);
      assertEquals(1, n(stats, "todayDeliveredCount"));
      assertEquals(2, n(stats, "totalDeliveredCount"));
      assertEquals(14, n(stats, "avgDeliveryMinutes"));
      assertEquals(0, n(delivery.profile(winner), "totalDeliveredCount"));
      var today = (List<Map<String, Object>>) delivery.page(other, true, null, "today").get("items");
      assertEquals(1, today.size());
      assertEquals(second, today.getFirst().get("id"));
      assertEquals(12L, today.getFirst().get("durationMinutes"));
      assertEquals(publicFields, today.getFirst().keySet());
      assertEquals(List.of(), delivery.page(other, true, second, "today").get("items"));
      var earlier = (List<Map<String, Object>>) delivery.page(other, true, second).get("items");
      assertEquals(first, earlier.getFirst().get("id"));
      assertEquals(16L, earlier.getFirst().get("durationMinutes"));
      assertEquals(
          8,
          jdbc.queryForObject(
              "SELECT COUNT(*) FROM delivery_task_events WHERE task_id=?", Integer.class, first));
    } finally {
      jdbc.update("UPDATE stores SET is_open=FALSE WHERE id=?", store);
      catalog.evictMenu(store);
    }
  }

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
  void seededShopsWaitForTheirMerchantAndIgnoreEvenAnOverdueSimulatorTimer() {
    assertEquals(List.of(1L, 3L), db.merchantStoreIds(n(db.userByName("merchant1"), "id")));
    assertEquals(List.of(2L, 4L), db.merchantStoreIds(n(db.userByName("merchant2"), "id")));
    long user = newUser(), merchant = n(db.userByName("merchant1"), "id");
    String oid = s(create(user, 3011), "id");
    orders.pay(user, oid, id());
    fulfillment.consume(map("eventId", id(), "type", "order.paid", "orderId", oid));
    assertNull(db.orderById(oid).get("next_run_at"));
    jdbc.update("UPDATE orders SET next_run_at=UTC_TIMESTAMP(6) WHERE id=?", oid);
    assertFalse(db.dueOrders().contains(oid));
    fulfillment.advance(oid);
    assertEquals("NOT_STARTED", orders.get(user, oid).get("fulfillmentState"));
    assertThrows(ApiException.class, () -> fulfillment.accept(oid));
    merchantCatalog.acceptOrder(merchant, 3, oid);
    assertEquals("CANNOT_CANCEL", assertThrows(ApiException.class, () -> orders.cancel(user, oid, id())).code);
    merchantCatalog.prepareOrder(merchant, 3, oid);
    merchantCatalog.dispatchOrder(merchant, 3, oid);
    assertThrows(ApiException.class, () -> fulfillment.complete(oid));
    assertEquals("OPEN", db.orderById(oid).get("task_status"));
  }

  Map<String, Object> agentTask(long user) {
    return agentTask(user, true);
  }

  Map<String, Object> agentTask(long user, boolean preloadMealMethod) {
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
    // Business tests prepare the method prerequisite; protocol/selection are tested separately.
    if (preloadMealMethod)
      tx.executeWithoutResult(
          status -> skills.load(agentRunsRow(s(claimed, "id")), "meal-selection", "业务测试前置方法"));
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
    return agentCard(user, 1011);
  }

  Map<String, Object> agentCard(long user, long skuId) {
    var run = agentTask(user);
    agentResult(run, "set_constraints", map("budget", 3000));
    var quote =
        agentResult(
            run,
            "quote_selection",
            map(
                "items",
                List.of(map("skuId", skuId, "quantity", 1, "note", "")),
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
    tx.executeWithoutResult(
        status -> skills.load(agentRunsRow(s(run, "id")), "coupon-selection", "优惠步骤恢复前置方法"));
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
    agentResult(run, "load_skill", map("skillId", "meal-selection", "purpose", "比较新预算下的方案"));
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
