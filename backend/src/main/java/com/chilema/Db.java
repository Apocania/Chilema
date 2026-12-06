package com.chilema;

import java.util.*;
import org.apache.ibatis.annotations.*;

@Mapper
public interface Db {
  @Select("SELECT id FROM stores WHERE id=1 FOR UPDATE")
  Long lockSeed();

  @Select("SELECT * FROM users WHERE username=#{name}")
  Map<String, Object> userByName(String name);

  @Select("SELECT id,username,display_name FROM users WHERE id=#{id}")
  Map<String, Object> user(long id);

  @Select("SELECT id FROM users WHERE id=#{id} FOR UPDATE")
  Long lockUser(long id);

  @Insert(
      "INSERT INTO users(username,display_name,password_hash)"
          + " VALUES(#{username},#{displayName},#{password})")
  int insertUser(
      @Param("username") String username,
      @Param("displayName") String displayName,
      @Param("password") String password);

  @Insert("INSERT INTO carts(user_id) VALUES(#{id})")
  void createCart(long id);

  @Insert(
      "INSERT INTO addresses(user_id,label,recipient,detail) VALUES(#{id},'家','演示用户','春日路 28 号 ·"
          + " 一层前台（模拟地址）')")
  void createAddress(long id);

  @Insert("INSERT INTO wallet_accounts VALUES(#{id},50000)")
  void createWallet(long id);

  @Insert(
      "INSERT INTO wallet_ledger(user_id,business_type,business_id,amount,balance_after)"
          + " VALUES(#{id},'OPENING','opening',50000,50000)")
  void opening(long id);

  @Insert(
      "INSERT INTO sessions VALUES(#{hash},#{userId},DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 7 DAY))")
  void session(@Param("hash") String hash, @Param("userId") long userId);

  @Select(
      "SELECT u.id,u.username,u.display_name FROM sessions s JOIN users u ON u.id=s.user_id WHERE"
          + " s.token_hash=#{hash} AND s.expires_at>UTC_TIMESTAMP(6)")
  Map<String, Object> sessionUser(String hash);

  @Delete("DELETE FROM sessions WHERE token_hash=#{hash}")
  void deleteSession(String hash);

  @Select("SELECT id,label,recipient,detail FROM addresses WHERE user_id=#{userId} ORDER BY id")
  List<Map<String, Object>> addresses(long userId);

  @Select("SELECT id,label,recipient,detail FROM addresses WHERE user_id=#{userId} AND id=#{id}")
  Map<String, Object> address(@Param("userId") long userId, @Param("id") long id);

  @Select("SELECT * FROM stores ORDER BY id")
  List<Map<String, Object>> stores();

  @Select("SELECT * FROM stores WHERE id=#{id}")
  Map<String, Object> store(long id);

  @Select("SELECT * FROM products WHERE id=#{id}")
  Map<String, Object> product(long id);

  @Select(
      "SELECT p.id product_id,p.store_id,p.name"
          + " product_name,p.description,p.category,p.tags,p.image,p.spice_level,p.ingredients,p.ingredients_known,p.attributes_version,s.id"
          + " sku_id,s.name sku_name,s.price,s.version,i.on_hand-i.reserved available FROM products"
          + " p JOIN skus s ON p.id=s.product_id JOIN inventory i ON i.sku_id=s.id WHERE"
          + " p.active=TRUE AND (#{storeId} IS NULL OR p.store_id=#{storeId}) AND (#{search}='' OR"
          + " p.name LIKE CONCAT('%',#{search},'%') OR p.tags LIKE CONCAT('%',#{search},'%')) ORDER"
          + " BY p.id,s.id")
  List<Map<String, Object>> menu(@Param("storeId") Long storeId, @Param("search") String search);

  @Select(
      "SELECT p.id product_id,p.store_id,p.name"
          + " product_name,p.description,p.category,p.tags,p.image,p.active,p.spice_level,p.ingredients,p.ingredients_known,p.attributes_version,s.id"
          + " sku_id,s.name sku_name,s.price,s.version,i.on_hand,i.reserved,i.on_hand-i.reserved"
          + " available FROM skus s JOIN products p ON p.id=s.product_id JOIN inventory i ON"
          + " i.sku_id=s.id WHERE s.id=#{id} FOR UPDATE")
  Map<String, Object> lockSku(long id);

  @Select("SELECT * FROM carts WHERE user_id=#{id}")
  Map<String, Object> cart(long id);

  @Select("SELECT * FROM carts WHERE user_id=#{id} FOR UPDATE")
  Map<String, Object> lockCart(long id);

  @Select(
      "SELECT c.sku_id,c.quantity,c.note,s.price,s.name sku_name,s.version,p.id product_id,p.name"
          + " product_name,p.store_id,p.category,p.tags,p.image,p.active,p.spice_level,p.ingredients,p.ingredients_known,p.attributes_version,i.on_hand-i.reserved"
          + " available FROM cart_items c JOIN skus s ON s.id=c.sku_id JOIN products p ON"
          + " p.id=s.product_id JOIN inventory i ON i.sku_id=s.id WHERE c.user_id=#{id} ORDER BY"
          + " c.sku_id")
  List<Map<String, Object>> cartItems(long id);

  @Delete("DELETE FROM cart_items WHERE user_id=#{id}")
  void clearCart(long id);

  @Update("UPDATE carts SET store_id=#{storeId},version=version+1 WHERE user_id=#{userId}")
  void bumpCart(@Param("userId") long userId, @Param("storeId") Long storeId);

  @Insert(
      "INSERT INTO cart_items VALUES(#{userId},#{skuId},#{quantity},#{note}) ON DUPLICATE KEY"
          + " UPDATE quantity=#{quantity},note=#{note}")
  void putItem(
      @Param("userId") long userId,
      @Param("skuId") long skuId,
      @Param("quantity") int quantity,
      @Param("note") String note);

  @Delete("DELETE FROM cart_items WHERE user_id=#{userId} AND sku_id=#{skuId}")
  void removeItem(@Param("userId") long userId, @Param("skuId") long skuId);

  @Select(
      "SELECT t.*,c.id user_coupon_id,c.state,c.order_id FROM coupon_templates t LEFT JOIN"
          + " user_coupons c ON c.template_id=t.id AND c.user_id=#{userId} WHERE (#{storeId} IS"
          + " NULL OR t.store_id=#{storeId}) ORDER BY t.id")
  List<Map<String, Object>> coupons(@Param("userId") long userId, @Param("storeId") Long storeId);

  @Select("SELECT * FROM coupon_templates WHERE id=#{id} AND expires_at>UTC_TIMESTAMP(6)")
  Map<String, Object> couponTemplate(long id);

  @Insert(
      "INSERT INTO user_coupons(user_id,template_id) VALUES(#{userId},#{id}) ON DUPLICATE KEY"
          + " UPDATE template_id=VALUES(template_id)")
  void claim(@Param("userId") long userId, @Param("id") long id);

  @Select(
      "SELECT c.*,t.store_id,t.name coupon_name,t.threshold_amount,t.discount_amount,t.expires_at"
          + " FROM user_coupons c JOIN coupon_templates t ON t.id=c.template_id WHERE c.id=#{id}"
          + " AND c.user_id=#{userId} FOR UPDATE")
  Map<String, Object> lockCoupon(@Param("userId") long userId, @Param("id") long id);

  @Update("UPDATE user_coupons SET state=#{state},order_id=#{orderId} WHERE id=#{id}")
  void couponState(
      @Param("id") long id, @Param("state") String state, @Param("orderId") String orderId);

  @Update(
      "UPDATE user_coupons c JOIN coupon_templates t ON t.id=c.template_id SET"
          + " c.state=IF(t.expires_at>UTC_TIMESTAMP(6),'AVAILABLE','EXPIRED'),c.order_id=NULL WHERE"
          + " c.id=#{id} AND c.order_id=#{orderId}")
  void releaseCoupon(@Param("id") long id, @Param("orderId") String orderId);

  @Select("SELECT UTC_TIMESTAMP(6)")
  java.time.LocalDateTime now();

  @Insert(
      "INSERT INTO"
          + " quotes(id,user_id,store_id,cart_version,address_id,coupon_id,fingerprint,snapshot,expires_at,source_type,source_id,source_version)"
          + " VALUES(#{id},#{userId},#{storeId},#{version},#{addressId},#{couponId},#{fingerprint},#{snapshot},DATE_ADD(UTC_TIMESTAMP(6),INTERVAL"
          + " #{ttl} SECOND),COALESCE(#{sourceType},'CART'),#{sourceId},#{sourceVersion})")
  void quote(Map<String, Object> values);

  @Select("SELECT * FROM quotes WHERE id=#{id} AND user_id=#{userId} FOR UPDATE")
  Map<String, Object> lockQuote(@Param("userId") long userId, @Param("id") String id);

  @Select("SELECT * FROM orders WHERE quote_id=#{id} AND user_id=#{userId}")
  Map<String, Object> orderByQuote(@Param("userId") long userId, @Param("id") String id);

  @Insert(
      "INSERT INTO"
          + " orders(id,user_id,store_id,quote_id,payment_state,fulfillment_state,total_amount,snapshot,coupon_id,expires_at)"
          + " VALUES(#{id},#{userId},#{storeId},#{quoteId},'PENDING','NOT_STARTED',#{total},#{snapshot},#{couponId},DATE_ADD(UTC_TIMESTAMP(6),INTERVAL"
          + " #{ttl} SECOND))")
  void order(Map<String, Object> values);

  @Select("SELECT * FROM orders WHERE id=#{id}")
  Map<String, Object> orderById(String id);

  @Select("SELECT * FROM orders WHERE id=#{id} FOR UPDATE")
  Map<String, Object> lockOrder(String id);

  @Select("SELECT * FROM orders WHERE user_id=#{id} ORDER BY created_at DESC LIMIT 100")
  List<Map<String, Object>> orders(long id);

  @Select(
      "SELECT state,description,created_at FROM order_state_events WHERE order_id=#{id} ORDER BY"
          + " id")
  List<Map<String, Object>> history(String id);

  @Insert(
      "INSERT INTO order_state_events(order_id,state,description)"
          + " VALUES(#{id},#{state},#{description})")
  void historyEvent(
      @Param("id") String id,
      @Param("state") String state,
      @Param("description") String description);

  @Update(
      "UPDATE orders SET"
          + " payment_state=#{paymentState},fulfillment_state=#{fulfillmentState},version=version+1,next_run_at=NULL"
          + " WHERE id=#{id}")
  void orderState(
      @Param("id") String id,
      @Param("paymentState") String paymentState,
      @Param("fulfillmentState") String fulfillmentState);

  @Update(
      "UPDATE orders SET payment_state='PAID',paid_at=UTC_TIMESTAMP(6),version=version+1 WHERE"
          + " id=#{id} AND payment_state='PENDING' AND expires_at>UTC_TIMESTAMP(6)")
  int paid(String id);

  @Update(
      "UPDATE orders SET"
          + " fulfillment_state=#{state},next_run_at=IF(#{delay}<0,NULL,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL"
          + " #{delay} SECOND)),version=version+1 WHERE id=#{id}")
  void fulfillment(@Param("id") String id, @Param("state") String state, @Param("delay") int delay);

  @Select(
      "SELECT id FROM orders WHERE payment_state='PENDING' AND expires_at<=UTC_TIMESTAMP(6) ORDER"
          + " BY expires_at LIMIT 30")
  List<String> expiredOrders();

  @Select(
      "SELECT id FROM orders WHERE payment_state='PAID' AND next_run_at<=UTC_TIMESTAMP(6) ORDER BY"
          + " next_run_at LIMIT 30")
  List<String> dueOrders();

  @Update(
      "UPDATE inventory SET reserved=reserved+#{quantity} WHERE sku_id=#{id} AND"
          + " on_hand-reserved>=#{quantity}")
  int reserve(@Param("id") long id, @Param("quantity") int quantity);

  @Insert("INSERT INTO stock_reservations VALUES(#{orderId},#{id},#{quantity},'HELD')")
  void reservation(
      @Param("orderId") String orderId, @Param("id") long id, @Param("quantity") int quantity);

  @Select("SELECT * FROM stock_reservations WHERE order_id=#{id} ORDER BY sku_id FOR UPDATE")
  List<Map<String, Object>> reservations(String id);

  @Update(
      "UPDATE inventory SET reserved=reserved-#{quantity},on_hand=on_hand-#{quantity} WHERE"
          + " sku_id=#{id} AND reserved>=#{quantity}")
  int consumeStock(@Param("id") long id, @Param("quantity") int quantity);

  @Update(
      "UPDATE inventory SET reserved=reserved-#{quantity} WHERE sku_id=#{id} AND"
          + " reserved>=#{quantity}")
  int releaseStock(@Param("id") long id, @Param("quantity") int quantity);

  @Update("UPDATE inventory SET on_hand=on_hand+#{quantity} WHERE sku_id=#{id}")
  void returnStock(@Param("id") long id, @Param("quantity") int quantity);

  @Update("UPDATE stock_reservations SET state=#{state} WHERE order_id=#{orderId} AND sku_id=#{id}")
  void reservationState(
      @Param("orderId") String orderId, @Param("id") long id, @Param("state") String state);

  @Select("SELECT balance FROM wallet_accounts WHERE user_id=#{id}")
  Long balance(long id);

  @Select("SELECT balance FROM wallet_accounts WHERE user_id=#{id} FOR UPDATE")
  Long lockWallet(long id);

  @Update(
      "UPDATE wallet_accounts SET balance=balance-#{amount} WHERE user_id=#{id} AND"
          + " balance>=#{amount}")
  int debit(@Param("id") long id, @Param("amount") long amount);

  @Update("UPDATE wallet_accounts SET balance=balance+#{amount} WHERE user_id=#{id}")
  void credit(@Param("id") long id, @Param("amount") long amount);

  @Insert(
      "INSERT INTO wallet_ledger(user_id,business_type,business_id,amount,balance_after)"
          + " VALUES(#{userId},#{type},#{id},#{amount},#{balance})")
  void appendLedger(
      @Param("userId") long userId,
      @Param("type") String type,
      @Param("id") String id,
      @Param("amount") long amount,
      @Param("balance") long balance);

  @Select(
      "SELECT id,business_type,business_id,amount,balance_after,created_at FROM wallet_ledger WHERE"
          + " user_id=#{id} ORDER BY id DESC LIMIT 100")
  List<Map<String, Object>> ledger(long id);

  @Insert("INSERT INTO payments(id,order_id,amount) VALUES(#{id},#{orderId},#{amount})")
  void payment(
      @Param("id") String id, @Param("orderId") String orderId, @Param("amount") long amount);

  @Select("SELECT * FROM payments WHERE order_id=#{id}")
  Map<String, Object> paymentByOrder(String id);

  @Insert("INSERT INTO refunds(id,payment_id,amount) VALUES(#{id},#{paymentId},#{amount})")
  void refund(
      @Param("id") String id, @Param("paymentId") String paymentId, @Param("amount") long amount);

  @Select(
      "SELECT * FROM idempotency_requests WHERE user_id=#{userId} AND operation=#{op} AND"
          + " request_key=#{key}")
  Map<String, Object> idempotency(
      @Param("userId") long userId, @Param("op") String op, @Param("key") String key);

  @Insert(
      "INSERT INTO idempotency_requests(user_id,operation,request_key,payload_hash,result)"
          + " VALUES(#{userId},#{op},#{key},#{hash},#{result})")
  void idempotencyResult(
      @Param("userId") long userId,
      @Param("op") String op,
      @Param("key") String key,
      @Param("hash") String hash,
      @Param("result") String result);

  @Insert(
      "INSERT INTO outbox_events(id,aggregate_id,event_type,payload)"
          + " VALUES(#{id},#{aggregateId},#{type},#{payload})")
  void outbox(
      @Param("id") String id,
      @Param("aggregateId") String aggregateId,
      @Param("type") String type,
      @Param("payload") String payload);

  @Select(
      "SELECT * FROM outbox_events WHERE (status='PENDING' AND next_retry_at<=UTC_TIMESTAMP(6)) OR"
          + " (status='CLAIMED' AND lease_until<UTC_TIMESTAMP(6)) ORDER BY created_at LIMIT 10 FOR"
          + " UPDATE SKIP LOCKED")
  List<Map<String, Object>> claimableEvents();

  @Update(
      "UPDATE outbox_events SET status='CLAIMED',lease_until=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 30"
          + " SECOND),attempts=attempts+1 WHERE id=#{id}")
  void claimEvent(String id);

  @Update(
      "UPDATE outbox_events SET status='SENT',lease_until=NULL WHERE id=#{id} AND"
          + " attempts=#{attempt}")
  void sentEvent(@Param("id") String id, @Param("attempt") int attempt);

  @Update(
      "UPDATE outbox_events SET"
          + " status='PENDING',lease_until=NULL,next_retry_at=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 10"
          + " SECOND),last_error=#{error} WHERE id=#{id} AND attempts=#{attempt}")
  void failedEvent(
      @Param("id") String id, @Param("attempt") int attempt, @Param("error") String error);

  @Select("SELECT COUNT(*) FROM consumer_receipts WHERE consumer_name=#{name} AND event_id=#{id}")
  int receipt(@Param("name") String name, @Param("id") String id);

  @Insert("INSERT INTO consumer_receipts(consumer_name,event_id) VALUES(#{name},#{id})")
  void receiptDone(@Param("name") String name, @Param("id") String id);

  @Insert(
      "INSERT IGNORE INTO"
          + " behavior_events(event_id,user_id,event_type,product_id,actor_type,data_origin,context,occurred_at)"
          + " VALUES(#{id},#{userId},#{type},#{productId},#{actor},#{origin},#{context},#{occurredAt})")
  void behavior(Map<String, Object> event);
}
