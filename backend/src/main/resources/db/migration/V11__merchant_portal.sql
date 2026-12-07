ALTER TABLE users
 ADD COLUMN role VARCHAR(24) NOT NULL DEFAULT 'CONSUMER';

ALTER TABLE stores
 ADD COLUMN fulfillment_mode VARCHAR(24) NOT NULL DEFAULT 'SIMULATED';

CREATE TABLE merchant_stores (
 user_id BIGINT NOT NULL,
 store_id BIGINT NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 PRIMARY KEY (user_id, store_id),
 INDEX (store_id),
 FOREIGN KEY (user_id) REFERENCES users(id),
 FOREIGN KEY (store_id) REFERENCES stores(id)
);

CREATE TABLE merchant_audit_logs (
 id BIGINT PRIMARY KEY AUTO_INCREMENT,
 user_id BIGINT NOT NULL,
 store_id BIGINT NOT NULL,
 action VARCHAR(48) NOT NULL,
 target_type VARCHAR(32) NOT NULL,
 target_id VARCHAR(64) NOT NULL,
 summary VARCHAR(300) NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 INDEX (store_id, created_at),
 FOREIGN KEY (user_id) REFERENCES users(id),
 FOREIGN KEY (store_id) REFERENCES stores(id)
);
