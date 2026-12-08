ALTER TABLE stores
 ALTER COLUMN fulfillment_mode SET DEFAULT 'MERCHANT',
 ALTER COLUMN delivery_mode SET DEFAULT 'RIDER',
 ALTER COLUMN pickup_point SET DEFAULT '门店取餐柜台';
ALTER TABLE orders ALTER COLUMN delivery_mode SET DEFAULT 'RIDER';

-- A simulated dispatch is not proof of pickup. Recover the last confirmed merchant
-- action for open business orders. Completed, cancelled and existing rider orders keep their history.
CREATE TEMPORARY TABLE rider_cutover (
 order_id CHAR(36) PRIMARY KEY,
 confirmed_state VARCHAR(24) NOT NULL,
 dispatch_log_id BIGINT NULL
);

START TRANSACTION;
UPDATE stores s LEFT JOIN lab_fixtures f ON f.store_id=s.id
SET s.fulfillment_mode='MERCHANT', s.delivery_mode='RIDER',
    s.pickup_point=COALESCE(NULLIF(TRIM(s.pickup_point),''),'门店取餐柜台'), s.version=s.version+1
WHERE f.store_id IS NULL AND (s.fulfillment_mode<>'MERCHANT' OR s.delivery_mode<>'RIDER'
 OR NULLIF(TRIM(s.pickup_point),'') IS NULL);

INSERT INTO rider_cutover(order_id,confirmed_state,dispatch_log_id)
SELECT o.id,
 CASE WHEN MAX(CASE WHEN a.action='ORDER_DISPATCH' THEN a.id END) IS NOT NULL THEN 'READY_FOR_PICKUP'
      WHEN MAX(CASE WHEN a.action='ORDER_PREPARE' THEN a.id END) IS NOT NULL THEN 'PREPARING'
      WHEN MAX(CASE WHEN a.action='ORDER_ACCEPT' THEN a.id END) IS NOT NULL THEN 'ACCEPTED'
      ELSE 'NOT_STARTED' END,
 MAX(CASE WHEN a.action='ORDER_DISPATCH' THEN a.id END)
FROM orders o
LEFT JOIN lab_fixtures f ON f.store_id=o.store_id
LEFT JOIN merchant_audit_logs a ON a.store_id=o.store_id AND a.target_type='ORDER' AND a.target_id=o.id
WHERE f.store_id IS NULL AND o.delivery_mode='SIMULATED'
 AND (o.payment_state='PENDING' OR (o.payment_state='PAID' AND o.fulfillment_state<>'COMPLETED'))
GROUP BY o.id;

UPDATE orders o JOIN rider_cutover c ON c.order_id=o.id JOIN stores s ON s.id=o.store_id
SET o.delivery_mode='RIDER', o.pickup_point_snapshot=s.pickup_point, o.next_run_at=NULL,
    o.fulfillment_state=c.confirmed_state, o.version=o.version+1;

INSERT INTO delivery_tasks(id,order_id,created_at)
SELECT UUID(),c.order_id,a.created_at FROM rider_cutover c JOIN merchant_audit_logs a ON a.id=c.dispatch_log_id;

INSERT INTO delivery_task_events(task_id,task_version,actor_id,action,to_status,created_at)
SELECT t.id,1,a.user_id,'DISPATCH','OPEN',a.created_at
FROM rider_cutover c JOIN delivery_tasks t ON t.order_id=c.order_id
JOIN merchant_audit_logs a ON a.id=c.dispatch_log_id;

INSERT INTO order_state_events(order_id,state,description)
SELECT c.order_id,c.confirmed_state,
 CASE c.confirmed_state
  WHEN 'READY_FOR_PICKUP' THEN '已按商家出餐记录恢复，等待骑手领取'
  WHEN 'PREPARING' THEN '已按商家记录恢复，等待确认出餐'
  WHEN 'ACCEPTED' THEN '已按商家记录恢复，等待开始备餐'
  ELSE '已转为商家接单，等待门店确认' END
FROM rider_cutover c JOIN orders o ON o.id=c.order_id WHERE o.payment_state='PAID';
COMMIT;
DROP TEMPORARY TABLE rider_cutover;
