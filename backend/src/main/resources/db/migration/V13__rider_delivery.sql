ALTER TABLE stores
 ADD COLUMN delivery_mode VARCHAR(20) NOT NULL DEFAULT 'SIMULATED',
 ADD COLUMN pickup_point VARCHAR(200) NULL;

ALTER TABLE orders
 ADD COLUMN delivery_mode VARCHAR(20) NOT NULL DEFAULT 'SIMULATED',
 ADD COLUMN pickup_point_snapshot VARCHAR(200) NULL;

CREATE TABLE rider_profiles (
 user_id BIGINT PRIMARY KEY,
 accepting_tasks BOOLEAN NOT NULL DEFAULT FALSE,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE delivery_tasks (
 id CHAR(36) PRIMARY KEY,
 order_id CHAR(36) NOT NULL UNIQUE,
 rider_id BIGINT NULL,
 status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
 active_rider_id BIGINT GENERATED ALWAYS AS
   (CASE WHEN status IN ('ASSIGNED','PICKED_UP') THEN rider_id END) STORED,
 UNIQUE KEY uq_active_rider (active_rider_id),
 version BIGINT NOT NULL DEFAULT 1,
 issue_note VARCHAR(200) NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 claimed_at DATETIME(6), picked_up_at DATETIME(6), delivered_at DATETIME(6),
 CHECK ((status='OPEN' AND rider_id IS NULL) OR
        (status IN ('ASSIGNED','PICKED_UP','DELIVERED') AND rider_id IS NOT NULL)),
 INDEX(status,created_at,id), INDEX(rider_id,status,delivered_at,id),
 FOREIGN KEY (order_id) REFERENCES orders(id),
 FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id)
);

CREATE TABLE delivery_task_events (
 task_id CHAR(36) NOT NULL, task_version BIGINT NOT NULL,
 actor_id BIGINT NOT NULL, action VARCHAR(24) NOT NULL,
 from_status VARCHAR(16) NULL, to_status VARCHAR(16) NOT NULL,
 note VARCHAR(200) NULL, created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 PRIMARY KEY (task_id,task_version),
 FOREIGN KEY (task_id) REFERENCES delivery_tasks(id),
 FOREIGN KEY (actor_id) REFERENCES users(id)
);
