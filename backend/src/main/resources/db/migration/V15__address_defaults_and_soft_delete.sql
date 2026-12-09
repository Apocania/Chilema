ALTER TABLE addresses
  ADD COLUMN is_default BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN deleted BOOLEAN NOT NULL DEFAULT FALSE,
  ADD INDEX idx_addresses_user_active (user_id, deleted, is_default, id);

UPDATE addresses a
JOIN (SELECT user_id, MIN(id) AS first_id FROM addresses GROUP BY user_id) first_address
  ON a.id = first_address.first_id
SET a.is_default = TRUE;

CREATE INDEX idx_orders_paid_sales ON orders(payment_state, paid_at, store_id);
