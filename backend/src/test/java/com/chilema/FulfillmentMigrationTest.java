package com.chilema;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.MySQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers(disabledWithoutDocker = true)
class FulfillmentMigrationTest {
  @Container static MySQLContainer<?> mysql = new MySQLContainer<>("mysql:8.4.7");

  @Test
  void upgradeKeepsOnlyConfirmedHandoffsForOpenOrders() {
    var source =
        new DriverManagerDataSource(mysql.getJdbcUrl(), mysql.getUsername(), mysql.getPassword());
    Flyway.configure().dataSource(source).target("13").load().migrate();
    var jdbc = new JdbcTemplate(source);
    jdbc.update("INSERT INTO users(id,username,display_name,password_hash) VALUES(1,'old-shop','门店','test')");
    jdbc.update("INSERT INTO addresses(id,user_id,label,recipient,detail) VALUES(1,1,'家','买家','前台')");
    jdbc.update("UPDATE stores SET pickup_point='东门' WHERE id=1");
    jdbc.update("""
        INSERT INTO lab_fixtures(run_id,scenario,user_id,store_id,product_id,sku_id,opening_balance,initial_stock)
        VALUES(UUID(),'test',1,4,401,4011,0,1)
        """);
    oldOrder(jdbc, "pending", 1, "PENDING", "NOT_STARTED");
    oldOrder(jdbc, "automatic", 1, "PAID", "DELIVERING");
    oldOrder(jdbc, "accepted", 1, "PAID", "PREPARING");
    oldOrder(jdbc, "preparing", 1, "PAID", "PREPARING");
    oldOrder(jdbc, "dispatched", 1, "PAID", "DELIVERING");
    oldOrder(jdbc, "completed", 1, "PAID", "COMPLETED");
    oldOrder(jdbc, "cancelled", 1, "REFUNDED", "CANCELLED");
    oldOrder(jdbc, "rider", 1, "PAID", "READY_FOR_PICKUP");
    oldOrder(jdbc, "fixture", 4, "PAID", "ACCEPTED");
    jdbc.update("UPDATE orders SET delivery_mode='RIDER',pickup_point_snapshot='西门',next_run_at=NULL WHERE id='rider'");
    jdbc.update("INSERT INTO delivery_tasks(id,order_id) VALUES('original-task','rider')");
    var actions = Map.of("accepted", "ORDER_ACCEPT", "preparing", "ORDER_PREPARE", "dispatched", "ORDER_DISPATCH");
    actions.forEach((order, action) ->
        jdbc.update("""
            INSERT INTO merchant_audit_logs(user_id,store_id,action,target_type,target_id,summary)
            VALUES(1,1,?,'ORDER',?,'已确认')
            """, action, order));

    Flyway.configure().dataSource(source).load().migrate();
    var expectedStates = Map.of(
        "pending", "NOT_STARTED",
        "automatic", "NOT_STARTED",
        "accepted", "ACCEPTED",
        "preparing", "PREPARING",
        "dispatched", "READY_FOR_PICKUP");
    expectedStates.forEach((id, state) -> {
      var order = jdbc.queryForMap("SELECT * FROM orders WHERE id=?", id);
      assertEquals(state, order.get("fulfillment_state"));
      assertEquals("RIDER", order.get("delivery_mode"));
      assertEquals("东门", order.get("pickup_point_snapshot"));
      assertNull(order.get("next_run_at"));
    });
    assertEquals(List.of("dispatched", "rider"),
        jdbc.queryForList("SELECT order_id FROM delivery_tasks ORDER BY order_id", String.class));
    assertEquals(1, jdbc.queryForObject("""
        SELECT COUNT(*) FROM delivery_task_events e JOIN delivery_tasks t ON t.id=e.task_id
        WHERE t.order_id='dispatched' AND t.status='OPEN' AND e.action='DISPATCH' AND e.actor_id=1
        """, Integer.class));
    assertEquals("西门", jdbc.queryForObject("SELECT pickup_point_snapshot FROM orders WHERE id='rider'", String.class));
    for (String id : List.of("completed", "cancelled", "fixture"))
      assertEquals("SIMULATED", jdbc.queryForObject("SELECT delivery_mode FROM orders WHERE id=?", String.class, id));
    assertEquals("SIMULATED", jdbc.queryForObject("SELECT delivery_mode FROM stores WHERE id=4", String.class));
  }

  private void oldOrder(JdbcTemplate jdbc, String id, int store, String payment, String state) {
    jdbc.update("""
        INSERT INTO quotes(id,user_id,store_id,cart_version,address_id,fingerprint,snapshot,expires_at)
        VALUES(?,1,?,1,1,'test',JSON_OBJECT(),UTC_TIMESTAMP())
        """, id, store);
    jdbc.update("""
        INSERT INTO orders(id,user_id,store_id,quote_id,payment_state,fulfillment_state,total_amount,snapshot,expires_at,next_run_at)
        VALUES(?,1,?,?,?,?,100,JSON_OBJECT(),UTC_TIMESTAMP(),UTC_TIMESTAMP())
        """, id, store, id, payment, state);
  }
}
