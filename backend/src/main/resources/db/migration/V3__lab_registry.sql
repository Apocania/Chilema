CREATE TABLE lab_fixtures (
 run_id CHAR(36) PRIMARY KEY, scenario VARCHAR(40) NOT NULL,
 user_id BIGINT NOT NULL UNIQUE, contender_id BIGINT NULL,
 store_id BIGINT NOT NULL UNIQUE, product_id BIGINT NOT NULL UNIQUE, sku_id BIGINT NOT NULL UNIQUE,
 opening_balance BIGINT NOT NULL, initial_stock INT NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
);
CREATE TABLE lab_rules (
 run_id CHAR(36) NOT NULL, kind VARCHAR(40) NOT NULL,
 remaining INT NOT NULL, expires_at DATETIME(6) NOT NULL,
 PRIMARY KEY(run_id,kind), FOREIGN KEY(run_id) REFERENCES lab_fixtures(run_id)
);
