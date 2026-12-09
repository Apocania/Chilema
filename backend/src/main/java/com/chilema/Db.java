package com.chilema;

import java.util.*;
import org.apache.ibatis.annotations.*;

@Mapper
public interface Db {
  @Select("SELECT id FROM stores WHERE id=1 FOR UPDATE")
  Long lockSeed();

  @Select("SELECT * FROM users WHERE username=#{name}")
  Map<String, Object> userByName(String name);

  @Select("SELECT id,username,display_name,role FROM users WHERE id=#{id}")
  Map<String, Object> user(long id);

  @Select("SELECT * FROM users WHERE id=#{id}")
  Map<String, Object> account(long id);

  @Insert(
      "INSERT INTO users(username,display_name,password_hash,role)"
          + " VALUES(#{username},#{displayName},#{password},#{role})")
  @Options(useGeneratedKeys = true, keyProperty = "id")
  int insertAccount(Map<String, Object> values);

  @Update("UPDATE users SET role='MERCHANT' WHERE id=#{id}")
  void setMerchantRole(long id);

  @Select("SELECT COALESCE(MAX(id),0)+1 FROM stores")
  long nextStoreId();

  @Insert(
      "INSERT INTO"
          + " stores(id,name,category,description,image,is_open,delivery_fee,packaging_fee,min_spend,discount_threshold,discount_amount,eta_minutes,fulfillment_mode)"
          + " VALUES(#{id},#{name},#{category},#{description},'rice',FALSE,300,200,0,0,0,25,'MERCHANT')")
  void insertNewStore(
      @Param("id") long id,
      @Param("name") String name,
      @Param("category") String category,
      @Param("description") String description);

  @Select(
      "SELECT COUNT(*) FROM products p JOIN skus s ON s.product_id=p.id JOIN inventory i ON"
          + " i.sku_id=s.id WHERE p.store_id=#{storeId} AND p.active=TRUE AND s.sellable=TRUE AND"
          + " s.price>0 AND i.on_hand>i.reserved")
  int availableStoreSkus(long storeId);

  @Select("SELECT id FROM users WHERE id=#{id} FOR UPDATE")
  Long lockUser(long id);

  @Insert(
      "INSERT INTO users(username,display_name,password_hash,role)"
          + " VALUES(#{username},#{displayName},#{password},#{role})")
  int insertUserWithRole(
      @Param("username") String username,
      @Param("displayName") String displayName,
      @Param("password") String password,
      @Param("role") String role);

  @Select("SELECT EXISTS(SELECT 1 FROM merchant_stores WHERE store_id=#{id})")
  boolean hasStoreMerchant(long id);

  @Insert("INSERT IGNORE INTO merchant_stores(user_id,store_id) VALUES(#{userId},#{storeId})")
  void bindMerchantStore(@Param("userId") long userId, @Param("storeId") long storeId);

  @Select("SELECT store_id FROM merchant_stores WHERE user_id=#{userId} ORDER BY store_id")
  List<Long> merchantStoreIds(long userId);

  @Select("SELECT COUNT(*) FROM merchant_stores WHERE user_id=#{userId} AND store_id=#{storeId}")
  int ownsStore(@Param("userId") long userId, @Param("storeId") long storeId);

  @Select(
      "SELECT s.* FROM stores s JOIN merchant_stores ms ON ms.store_id=s.id WHERE"
          + " ms.user_id=#{userId} ORDER BY s.id")
  List<Map<String, Object>> merchantStores(long userId);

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
      "INSERT INTO addresses(user_id,is_default,label,recipient,detail) VALUES(#{id},TRUE,'家','演示用户','春日路 28 号 ·"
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
      "SELECT u.id,u.username,u.display_name,u.role FROM sessions s JOIN users u ON u.id=s.user_id"
          + " WHERE s.token_hash=#{hash} AND s.expires_at>UTC_TIMESTAMP(6)")
  Map<String, Object> sessionUser(String hash);

  @Delete("DELETE FROM sessions WHERE token_hash=#{hash}")
  void deleteSession(String hash);

  @Delete("DELETE FROM sessions WHERE user_id=#{id}")
  void deleteUserSessions(long id);

  @Select("SELECT id,label,recipient,detail,is_default FROM addresses WHERE user_id=#{userId} AND deleted=FALSE ORDER BY is_default DESC,id")
  List<Map<String, Object>> addresses(long userId);

  @Select("SELECT id,label,recipient,detail FROM addresses WHERE user_id=#{userId} AND id=#{id} AND deleted=FALSE")
  Map<String, Object> address(@Param("userId") long userId, @Param("id") long id);

  @Select("SELECT COUNT(*) FROM addresses WHERE user_id=#{user} AND deleted=FALSE")
  int countActiveAddresses(long user);

  @Update("UPDATE addresses SET is_default=FALSE WHERE user_id=#{user} AND is_default=TRUE")
  void clearDefaultAddress(long user);

  @Insert("INSERT INTO addresses(user_id,label,recipient,detail,is_default) VALUES(#{user},#{label},#{recipient},#{detail},#{isDefault})")
  @Options(useGeneratedKeys = true, keyProperty = "id")
  void insertAddress(Map<String, Object> row);

  @Update("UPDATE addresses SET label=#{label},recipient=#{recipient},detail=#{detail},is_default=#{isDefault} WHERE user_id=#{user} AND id=#{id} AND deleted=FALSE")
  void updateAddress(Map<String, Object> row);

  @Update("UPDATE addresses SET deleted=TRUE,is_default=FALSE WHERE user_id=#{user} AND id=#{id} AND deleted=FALSE")
  void softDeleteAddress(@Param("user") long user, @Param("id") long id);

  @Update("UPDATE addresses SET is_default=TRUE WHERE user_id=#{user} AND deleted=FALSE ORDER BY id LIMIT 1")
  void promoteFirstAddressDefault(long user);

  @Update("UPDATE addresses SET is_default=TRUE WHERE user_id=#{user} AND deleted=FALSE AND id!=#{excluded} ORDER BY id LIMIT 1")
  void promoteAnotherDefault(@Param("user") long user, @Param("excluded") long excluded);

  @Select("SELECT store_id, COUNT(*) AS sales FROM orders WHERE payment_state='PAID' AND paid_at >= UTC_TIMESTAMP(6) - INTERVAL 30 DAY GROUP BY store_id")
  List<Map<String,Object>> storeSales();

  @Select("""
      <script>
      SELECT s.product_id, SUM(r.quantity) AS sales FROM orders o
      JOIN stock_reservations r ON r.order_id=o.id JOIN skus s ON s.id=r.sku_id
      WHERE o.payment_state='PAID' AND o.paid_at >= UTC_TIMESTAMP(6) - INTERVAL 30 DAY
      <if test="storeId != null">AND o.store_id=#{storeId}</if>
      GROUP BY s.product_id
      </script>
      """)
  List<Map<String,Object>> productSales(@Param("storeId") Long storeId);

  @Select("SELECT * FROM stores ORDER BY id")
  List<Map<String, Object>> stores();

  @Select("SELECT * FROM stores WHERE id=#{id}")
  Map<String, Object> store(long id);

  @Select("SELECT * FROM stores WHERE id=#{id} FOR UPDATE")
  Map<String, Object> lockStore(long id);

  @Select("SELECT * FROM stores WHERE id=#{id} FOR SHARE")
  Map<String, Object> checkoutStore(long id);

  @Update(
      "UPDATE stores SET fulfillment_mode='MERCHANT',delivery_mode='RIDER',pickup_point=#{point},version=version+1 WHERE"
          + " id=#{id}")
  void deliverySettings(@Param("id") long id, @Param("point") String point);

  @Select("SELECT EXISTS(SELECT 1 FROM rider_profiles WHERE user_id=#{id})")
  boolean isRider(long id);

  @Insert("INSERT INTO rider_profiles(user_id) VALUES(#{userId})")
  void insertRiderProfile(long userId);

  @Insert("INSERT INTO delivery_tasks(id,order_id) VALUES(#{id},#{order})")
  void createDeliveryTask(@Param("id") String id, @Param("order") String order);

  @Insert(
      "INSERT INTO"
          + " delivery_task_events(task_id,task_version,actor_id,action,from_status,to_status,note)"
          + " VALUES(#{task},#{version},#{actor},#{action},#{before},#{after},#{note})")
  void deliveryEvent(
      @Param("task") String task,
      @Param("version") long version,
      @Param("actor") long actor,
      @Param("action") String action,
      @Param("before") String before,
      @Param("after") String after,
      @Param("note") String note);

  @Update(
      "UPDATE stores SET name=#{name},category=#{category},description=#{description},"
          + "is_open=#{open},auto_accept=#{autoAccept},delivery_fee=#{deliveryFee},packaging_fee=#{packagingFee},"
          + "min_spend=#{minSpend},discount_threshold=#{discountThreshold},"
          + "discount_amount=#{discountAmount},eta_minutes=#{etaMinutes},image=COALESCE(#{image},image),"
          + "pickup_point=COALESCE(NULLIF(TRIM(pickup_point),''),DEFAULT(pickup_point)),"
          + "delivery_mode='RIDER',fulfillment_mode='MERCHANT',version=version+1 WHERE id=#{id}")
  void updateStore(Map<String, Object> values);

  @Select("SELECT * FROM products WHERE id=#{id} FOR UPDATE")
  Map<String, Object> lockProduct(long id);

  @Select("SELECT COALESCE(MAX(id),1000)+1 FROM products")
  long nextProductId();

  @Select("SELECT COALESCE(MAX(id),10000)+1 FROM skus")
  long nextSkuId();

  @Insert(
      "INSERT INTO products(id,store_id,name,description,category,tags,image,active,"
          + "spice_level,ingredients,ingredients_known,attributes_version)"
          + " VALUES(#{id},#{storeId},#{name},#{description},#{category},#{tags},#{image},"
          + "#{active},#{spiceLevel},#{ingredients},#{ingredientsKnown},1)")
  void insertProduct(Map<String, Object> values);

  @Update(
      "UPDATE products SET name=#{name},description=#{description},category=#{category},"
          + "tags=#{tags},image=#{image},active=#{active},spice_level=#{spiceLevel},"
          + "ingredients=#{ingredients},ingredients_known=#{ingredientsKnown},"
          + "attributes_version=attributes_version+#{attributesBump}"
          + " WHERE id=#{id} AND store_id=#{storeId}")
  int updateProduct(Map<String, Object> values);

  @Insert(
      "INSERT INTO skus(id,product_id,name,price,version)"
          + " VALUES(#{id},#{productId},#{name},#{price},1)")
  void insertSku(
      @Param("id") long id,
      @Param("productId") long productId,
      @Param("name") String name,
      @Param("price") long price);

  @Insert("INSERT INTO inventory(sku_id,on_hand,reserved) VALUES(#{skuId},#{onHand},0)")
  void insertInventory(@Param("skuId") long skuId, @Param("onHand") int onHand);

  @Update("UPDATE skus SET name=#{name},price=#{price},version=version+1 WHERE id=#{id}")
  int updateSku(@Param("id") long id, @Param("name") String name, @Param("price") long price);

  @Update("UPDATE inventory SET on_hand=#{onHand} WHERE sku_id=#{skuId} AND #{onHand}>=reserved")
  int setInventoryOnHand(@Param("skuId") long skuId, @Param("onHand") int onHand);

  @Select(
      "SELECT p.id product_id,p.store_id,p.name product_name,p.description,p.category,p.tags,"
          + "p.image,p.active,p.spec_groups,p.spec_version,p.ingredients,p.ingredients_known,p.attributes_version,s.id"
          + " sku_id,s.name"
          + " sku_name,s.spec_values,s.combination_key,s.sellable,s.price,s.version,i.on_hand,i.reserved,i.on_hand-i.reserved"
          + " available FROM products p JOIN skus s ON p.id=s.product_id JOIN inventory i ON"
          + " i.sku_id=s.id WHERE p.store_id=#{storeId} ORDER BY p.id,s.id")
  List<Map<String, Object>> merchantCatalog(long storeId);

  String ORDER_VIEW =
      "SELECT o.*,t.id task_id,t.status task_status,t.version task_version,t.updated_at"
          + " task_updated,t.created_at task_ready,t.claimed_at task_claimed,t.picked_up_at"
          + " task_picked_up,t.delivered_at task_delivered,t.issue_note FROM orders o LEFT JOIN"
          + " delivery_tasks t ON t.order_id=o.id ";

  @Select("<script>" + ORDER_VIEW + """
      WHERE o.store_id=#{storeId}
      <choose>
        <when test="status == 'PENDING_ACCEPT'">
          AND o.payment_state='PAID' AND o.fulfillment_state='NOT_STARTED'
          ORDER BY o.paid_at, o.id
        </when>
        <when test="status == 'ACTIVE'">
          AND o.payment_state='PAID' AND o.fulfillment_state IN ('ACCEPTED','PREPARING','READY_FOR_PICKUP','DELIVERING')
          ORDER BY o.paid_at, o.id
        </when>
        <when test="status == 'COMPLETED'">
          AND (o.fulfillment_state='COMPLETED' OR o.payment_state IN ('CLOSED','REFUNDED'))
          ORDER BY o.created_at DESC, o.id
        </when>
        <otherwise>ORDER BY o.created_at DESC, o.id</otherwise>
      </choose>
      LIMIT 100
      </script>
      """)
  List<Map<String, Object>> storeOrders(@Param("storeId") long storeId, @Param("status") String status);

  @Select(
      "SELECT COUNT(CASE WHEN payment_state='PAID' AND fulfillment_state='NOT_STARTED' THEN 1 END)"
          + " pending_accept, COUNT(CASE WHEN payment_state='PAID' AND fulfillment_state"
          + " IN('ACCEPTED','PREPARING','READY_FOR_PICKUP','DELIVERING') THEN 1 END) in_progress,"
          + " COUNT(CASE WHEN payment_state='PAID' THEN 1 END) paid_orders, COALESCE(SUM(CASE WHEN"
          + " payment_state='PAID' THEN total_amount ELSE 0 END),0) paid_revenue FROM orders WHERE"
          + " store_id=#{storeId}")
  Map<String, Object> storeOrderStats(long storeId);

  @Select("""
      SELECT DATE_FORMAT(DATE_ADD(paid_at, INTERVAL 8 HOUR), '%Y-%m-%d') AS day_key,
             COUNT(*) AS paid_orders,
             COALESCE(SUM(total_amount), 0) AS paid_revenue
      FROM orders
      WHERE store_id=#{storeId}
        AND payment_state='PAID'
        AND paid_at>=#{sinceUtc}
      GROUP BY day_key
      ORDER BY day_key ASC
      """)
  List<Map<String, Object>> storeDailyTrend(
      @Param("storeId") long storeId, @Param("sinceUtc") java.time.LocalDateTime sinceUtc);

  @Select("""
      SELECT COUNT(CASE WHEN o.payment_state='PAID' AND o.fulfillment_state='NOT_STARTED' THEN 1 END) pending_accept,
             COUNT(CASE WHEN o.payment_state='PAID' AND o.fulfillment_state IN('ACCEPTED','PREPARING') THEN 1 END) preparing,
             COUNT(CASE WHEN o.payment_state='PAID' AND o.fulfillment_state='READY_FOR_PICKUP' THEN 1 END) ready_for_pickup,
             COUNT(CASE WHEN o.payment_state='PAID' AND o.fulfillment_state='DELIVERING' THEN 1 END) delivering,
             COUNT(CASE WHEN o.payment_state='PAID' AND t.issue_note IS NOT NULL THEN 1 END) open_issues,
             COUNT(CASE WHEN o.payment_state='PAID' AND o.paid_at>=#{todayStartUtc} THEN 1 END) today_orders,
             COALESCE(SUM(CASE WHEN o.payment_state='PAID' AND o.paid_at>=#{todayStartUtc} THEN o.total_amount ELSE 0 END),0) today_revenue
      FROM orders o
      LEFT JOIN delivery_tasks t ON t.order_id=o.id
      WHERE o.store_id=#{storeId}
      """)
  Map<String, Object> storeStatusBreakdown(
      @Param("storeId") long storeId,
      @Param("todayStartUtc") java.time.LocalDateTime todayStartUtc);

  @Select("""
      SELECT p.id, p.name, p.image, p.category, p.active,
             COALESCE(MIN(CASE WHEN s.sellable=TRUE THEN s.price END), MIN(s.price), 0) AS min_price,
             COALESCE(SUM(CASE WHEN s.sellable=TRUE THEN GREATEST(i.on_hand-i.reserved,0) ELSE 0 END), 0) AS total_available,
             COALESCE(sales.qty, 0) AS sales_30d
      FROM products p
      JOIN skus s ON s.product_id=p.id
      JOIN inventory i ON i.sku_id=s.id
      LEFT JOIN (
        SELECT s2.product_id, COALESCE(SUM(r.quantity), 0) AS qty
        FROM orders o
        JOIN stock_reservations r ON r.order_id=o.id
        JOIN skus s2 ON s2.id=r.sku_id
        WHERE o.store_id=#{storeId}
          AND o.payment_state='PAID'
          AND o.paid_at>=DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 30 DAY)
        GROUP BY s2.product_id
      ) sales ON sales.product_id=p.id
      WHERE p.store_id=#{storeId} AND p.active=TRUE
      GROUP BY p.id, p.name, p.image, p.category, p.active, sales.qty
      ORDER BY sales_30d DESC, p.id ASC
      LIMIT 6
      """)
  List<Map<String, Object>> storeTopProducts(long storeId);

  @Insert(
      "INSERT INTO merchant_audit_logs(user_id,store_id,action,target_type,target_id,summary)"
          + " VALUES(#{userId},#{storeId},#{action},#{targetType},#{targetId},#{summary})")
  void insertMerchantAudit(
      @Param("userId") long userId,
      @Param("storeId") long storeId,
      @Param("action") String action,
      @Param("targetType") String targetType,
      @Param("targetId") String targetId,
      @Param("summary") String summary);

  @Select(
      "SELECT a.id,a.user_id,u.username,u.display_name,a.store_id,a.action,a.target_type,"
          + "a.target_id,a.summary,a.created_at FROM merchant_audit_logs a JOIN users u ON"
          + " u.id=a.user_id WHERE a.store_id=#{storeId} ORDER BY a.id DESC LIMIT 50")
  List<Map<String, Object>> merchantAuditLogs(long storeId);

  @Select("SELECT * FROM products WHERE id=#{id}")
  Map<String, Object> product(long id);

  @Select(
      "SELECT p.id product_id,p.store_id,p.name"
          + " product_name,p.description,p.category,p.tags,p.image,p.spec_groups,p.spec_version,p.ingredients,p.ingredients_known,p.attributes_version,s.id"
          + " sku_id,s.name sku_name,s.spec_values,s.price,s.version,i.on_hand-i.reserved available"
          + " FROM products p JOIN skus s ON p.id=s.product_id JOIN inventory i ON i.sku_id=s.id"
          + " WHERE p.active=TRUE AND s.sellable=TRUE AND (#{storeId} IS NULL OR"
          + " p.store_id=#{storeId}) AND (#{search}='' OR p.name LIKE CONCAT('%',#{search},'%') OR"
          + " p.tags LIKE CONCAT('%',#{search},'%') OR s.name LIKE CONCAT('%',#{search},'%')) ORDER"
          + " BY p.id,s.id")
  List<Map<String, Object>> menu(@Param("storeId") Long storeId, @Param("search") String search);

  @Select(
      "SELECT p.id product_id,p.store_id,p.name"
          + " product_name,p.description,p.category,p.tags,p.image,(p.active AND s.sellable)"
          + " active,p.spec_groups,p.spec_version,p.ingredients,p.ingredients_known,p.attributes_version,s.id"
          + " sku_id,s.name"
          + " sku_name,s.spec_values,s.combination_key,s.price,s.version,i.on_hand,i.reserved,i.on_hand-i.reserved"
          + " available FROM skus s JOIN products p ON p.id=s.product_id JOIN inventory i ON"
          + " i.sku_id=s.id WHERE s.id=#{id} FOR UPDATE")
  Map<String, Object> lockSku(long id);

  @Select("SELECT * FROM carts WHERE user_id=#{id}")
  Map<String, Object> cart(long id);

  @Select("SELECT * FROM carts WHERE user_id=#{id} FOR UPDATE")
  Map<String, Object> lockCart(long id);

  @Select(
      "SELECT c.sku_id,c.quantity,c.note,s.price,s.name sku_name,s.version,p.id product_id,p.name"
          + " product_name,p.store_id,p.category,p.tags,p.image,(p.active AND s.sellable)"
          + " active,p.spec_groups,p.spec_version,s.spec_values,p.ingredients,p.ingredients_known,p.attributes_version,i.on_hand-i.reserved"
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

  @Select(ORDER_VIEW + "WHERE o.quote_id=#{id} AND o.user_id=#{userId}")
  Map<String, Object> orderByQuote(@Param("userId") long userId, @Param("id") String id);

  @Insert(
      "INSERT INTO"
          + " orders(id,user_id,store_id,quote_id,payment_state,fulfillment_state,total_amount,snapshot,coupon_id,delivery_mode,pickup_point_snapshot,expires_at)"
          + " VALUES(#{id},#{userId},#{storeId},#{quoteId},'PENDING','NOT_STARTED',#{total},#{snapshot},#{couponId},#{deliveryMode},#{pickupPoint},DATE_ADD(UTC_TIMESTAMP(6),INTERVAL"
          + " #{ttl} SECOND))")
  void order(Map<String, Object> values);

  @Select(ORDER_VIEW + "WHERE o.id=#{id}")
  Map<String, Object> orderById(String id);

  @Select("SELECT * FROM orders WHERE id=#{id} FOR UPDATE")
  Map<String, Object> lockOrder(String id);

  @Select(ORDER_VIEW + "WHERE o.user_id=#{id} ORDER BY o.created_at DESC LIMIT 100")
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
      "SELECT id FROM orders WHERE payment_state='PAID' AND delivery_mode='SIMULATED' AND"
          + " next_run_at<=UTC_TIMESTAMP(6) ORDER BY next_run_at LIMIT 30")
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
