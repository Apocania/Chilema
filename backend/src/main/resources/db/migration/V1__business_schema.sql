CREATE TABLE users (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, username VARCHAR(64) NOT NULL UNIQUE,
 display_name VARCHAR(64) NOT NULL, password_hash VARCHAR(100) NOT NULL
);
CREATE TABLE sessions (
 token_hash CHAR(64) PRIMARY KEY, user_id BIGINT NOT NULL, expires_at DATETIME(6) NOT NULL,
 INDEX(expires_at), FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE addresses (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, user_id BIGINT NOT NULL, label VARCHAR(32) NOT NULL,
 recipient VARCHAR(64) NOT NULL, detail VARCHAR(240) NOT NULL, FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE stores (
 id BIGINT PRIMARY KEY, name VARCHAR(100) NOT NULL, category VARCHAR(32) NOT NULL,
 description VARCHAR(240) NOT NULL, image VARCHAR(240) NOT NULL, is_open BOOLEAN NOT NULL DEFAULT TRUE,
 delivery_fee BIGINT NOT NULL, packaging_fee BIGINT NOT NULL, min_spend BIGINT NOT NULL DEFAULT 0,
 discount_threshold BIGINT NOT NULL, discount_amount BIGINT NOT NULL, eta_minutes INT NOT NULL,
 version BIGINT NOT NULL DEFAULT 1
);
CREATE TABLE products (
 id BIGINT PRIMARY KEY, store_id BIGINT NOT NULL, name VARCHAR(100) NOT NULL,
 description VARCHAR(300) NOT NULL, category VARCHAR(32) NOT NULL, tags VARCHAR(200) NOT NULL,
 image VARCHAR(240) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, FOREIGN KEY(store_id) REFERENCES stores(id)
);
CREATE TABLE skus (
 id BIGINT PRIMARY KEY, product_id BIGINT NOT NULL, name VARCHAR(64) NOT NULL,
 price BIGINT NOT NULL CHECK(price > 0), version BIGINT NOT NULL DEFAULT 1,
 FOREIGN KEY(product_id) REFERENCES products(id)
);
CREATE TABLE inventory (
 sku_id BIGINT PRIMARY KEY, on_hand INT NOT NULL, reserved INT NOT NULL DEFAULT 0,
 CHECK(reserved >= 0 AND on_hand >= reserved), FOREIGN KEY(sku_id) REFERENCES skus(id)
);
CREATE TABLE carts (
 user_id BIGINT PRIMARY KEY, store_id BIGINT NULL, version BIGINT NOT NULL DEFAULT 0,
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(store_id) REFERENCES stores(id)
);
CREATE TABLE cart_items (
 user_id BIGINT NOT NULL, sku_id BIGINT NOT NULL, quantity INT NOT NULL CHECK(quantity BETWEEN 1 AND 99),
 note VARCHAR(160) NOT NULL DEFAULT '', PRIMARY KEY(user_id, sku_id),
 FOREIGN KEY(user_id) REFERENCES carts(user_id), FOREIGN KEY(sku_id) REFERENCES skus(id)
);
CREATE TABLE coupon_templates (
 id BIGINT PRIMARY KEY, store_id BIGINT NOT NULL, name VARCHAR(80) NOT NULL,
 threshold_amount BIGINT NOT NULL, discount_amount BIGINT NOT NULL, expires_at DATETIME(6) NOT NULL,
 FOREIGN KEY(store_id) REFERENCES stores(id)
);
CREATE TABLE quotes (
 id CHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL, store_id BIGINT NOT NULL, cart_version BIGINT NOT NULL,
 address_id BIGINT NOT NULL, coupon_id BIGINT NULL, fingerprint CHAR(64) NOT NULL,
 snapshot JSON NOT NULL, expires_at DATETIME(6) NOT NULL, created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(address_id) REFERENCES addresses(id)
);
CREATE TABLE orders (
 id CHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL, store_id BIGINT NOT NULL, quote_id CHAR(36) NOT NULL UNIQUE,
 payment_state VARCHAR(24) NOT NULL, fulfillment_state VARCHAR(24) NOT NULL,
 total_amount BIGINT NOT NULL CHECK(total_amount >= 0), snapshot JSON NOT NULL, coupon_id BIGINT NULL,
 expires_at DATETIME(6) NOT NULL, paid_at DATETIME(6), next_run_at DATETIME(6),
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), version BIGINT NOT NULL DEFAULT 0,
 INDEX(user_id,created_at), INDEX(payment_state,expires_at), INDEX(fulfillment_state,next_run_at),
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(quote_id) REFERENCES quotes(id)
);
CREATE TABLE user_coupons (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, user_id BIGINT NOT NULL, template_id BIGINT NOT NULL,
 state VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE', order_id CHAR(36) NULL,
 UNIQUE(user_id,template_id), FOREIGN KEY(user_id) REFERENCES users(id),
 FOREIGN KEY(template_id) REFERENCES coupon_templates(id), FOREIGN KEY(order_id) REFERENCES orders(id)
);
CREATE TABLE stock_reservations (
 order_id CHAR(36) NOT NULL, sku_id BIGINT NOT NULL, quantity INT NOT NULL,
 state VARCHAR(20) NOT NULL, PRIMARY KEY(order_id,sku_id),
 FOREIGN KEY(order_id) REFERENCES orders(id), FOREIGN KEY(sku_id) REFERENCES skus(id)
);
CREATE TABLE wallet_accounts (
 user_id BIGINT PRIMARY KEY, balance BIGINT NOT NULL CHECK(balance >= 0), FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE wallet_ledger (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, user_id BIGINT NOT NULL, business_type VARCHAR(24) NOT NULL,
 business_id VARCHAR(80) NOT NULL, amount BIGINT NOT NULL, balance_after BIGINT NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), UNIQUE(user_id,business_type,business_id),
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE payments (
 id CHAR(36) PRIMARY KEY, order_id CHAR(36) NOT NULL UNIQUE, amount BIGINT NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), FOREIGN KEY(order_id) REFERENCES orders(id)
);
CREATE TABLE refunds (
 id CHAR(36) PRIMARY KEY, payment_id CHAR(36) NOT NULL UNIQUE, amount BIGINT NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), FOREIGN KEY(payment_id) REFERENCES payments(id)
);
CREATE TABLE idempotency_requests (
 user_id BIGINT NOT NULL, operation VARCHAR(32) NOT NULL, request_key VARCHAR(100) NOT NULL,
 payload_hash CHAR(64) NOT NULL, result JSON NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), PRIMARY KEY(user_id,operation,request_key)
);
CREATE TABLE order_state_events (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, order_id CHAR(36) NOT NULL, state VARCHAR(32) NOT NULL,
 description VARCHAR(200) NOT NULL, created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 FOREIGN KEY(order_id) REFERENCES orders(id)
);
CREATE TABLE outbox_events (
 id CHAR(36) PRIMARY KEY, aggregate_id CHAR(36) NOT NULL, event_type VARCHAR(64) NOT NULL,
 payload JSON NOT NULL, status VARCHAR(20) NOT NULL DEFAULT 'PENDING', attempts INT NOT NULL DEFAULT 0,
 next_retry_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), lease_until DATETIME(6),
 last_error VARCHAR(500), created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 INDEX(status,next_retry_at), INDEX(lease_until)
);
CREATE TABLE consumer_receipts (
 consumer_name VARCHAR(64) NOT NULL, event_id CHAR(36) NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), PRIMARY KEY(consumer_name,event_id)
);
CREATE TABLE behavior_events (
 event_id CHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL, event_type VARCHAR(32) NOT NULL,
 product_id BIGINT NULL, actor_type VARCHAR(16) NOT NULL, data_origin VARCHAR(16) NOT NULL,
 context JSON NOT NULL, occurred_at DATETIME(6) NOT NULL, received_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 INDEX(user_id,occurred_at), FOREIGN KEY(user_id) REFERENCES users(id)
);
