ALTER TABLE quotes ADD COLUMN source_type VARCHAR(24) NOT NULL DEFAULT 'CART',
 ADD COLUMN source_id CHAR(36) NULL, ADD COLUMN source_version BIGINT NULL;

CREATE TABLE agent_conversations (
 id CHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL, title VARCHAR(100) NOT NULL,
 revision BIGINT NOT NULL DEFAULT 0,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 INDEX(user_id,updated_at), FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE agent_runs (
 id CHAR(36) PRIMARY KEY, conversation_id CHAR(36) NOT NULL, user_id BIGINT NOT NULL,
 conversation_revision BIGINT NOT NULL, model_revision BIGINT NOT NULL,
 state VARCHAR(24) NOT NULL DEFAULT 'QUEUED', lease_version BIGINT NOT NULL DEFAULT 0,
 lease_until DATETIME(6) NULL, started_at DATETIME(6) NULL, deadline_at DATETIME(6) NULL,
 model_state JSON NULL, pending_calls JSON NULL, turns INT NOT NULL DEFAULT 0,
 tool_count INT NOT NULL DEFAULT 0, usage_data JSON NULL,
 error_code VARCHAR(64) NULL, error_message VARCHAR(500) NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 INDEX(state,lease_until), INDEX(conversation_id,created_at),
 FOREIGN KEY(conversation_id) REFERENCES agent_conversations(id),
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(model_revision) REFERENCES agent_model_settings(revision)
);
CREATE TABLE agent_events (
 id BIGINT PRIMARY KEY AUTO_INCREMENT, conversation_id CHAR(36) NOT NULL,
 run_id CHAR(36) NULL, event_type VARCHAR(40) NOT NULL, payload JSON NOT NULL,
 request_key VARCHAR(100) NULL, created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 UNIQUE(conversation_id,request_key), INDEX(conversation_id,id),
 FOREIGN KEY(conversation_id) REFERENCES agent_conversations(id), FOREIGN KEY(run_id) REFERENCES agent_runs(id)
);
CREATE TABLE agent_tool_calls (
 run_id CHAR(36) NOT NULL, step_id VARCHAR(100) NOT NULL, tool_name VARCHAR(80) NOT NULL,
 arguments_hash CHAR(64) NOT NULL, result JSON NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 PRIMARY KEY(run_id,step_id), FOREIGN KEY(run_id) REFERENCES agent_runs(id)
);
CREATE TABLE agent_drafts (
 id CHAR(36) PRIMARY KEY, conversation_id CHAR(36) NOT NULL, run_id CHAR(36) NOT NULL,
 user_id BIGINT NOT NULL, version BIGINT NOT NULL DEFAULT 1, selection JSON NOT NULL,
 budget BIGINT NULL CHECK(budget>=0), quote_id CHAR(36) NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 FOREIGN KEY(conversation_id) REFERENCES agent_conversations(id), FOREIGN KEY(run_id) REFERENCES agent_runs(id),
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(quote_id) REFERENCES quotes(id)
);
CREATE TABLE agent_cards (
 id CHAR(36) PRIMARY KEY, conversation_id CHAR(36) NOT NULL, run_id CHAR(36) NOT NULL,
 user_id BIGINT NOT NULL, draft_id CHAR(36) NOT NULL, quote_id CHAR(36) NOT NULL UNIQUE,
 revision BIGINT NOT NULL DEFAULT 1, state VARCHAR(24) NOT NULL DEFAULT 'QUOTED',
 reason VARCHAR(1000) NOT NULL, order_id CHAR(36) NULL UNIQUE,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), INDEX(conversation_id,created_at),
 FOREIGN KEY(conversation_id) REFERENCES agent_conversations(id), FOREIGN KEY(run_id) REFERENCES agent_runs(id),
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(draft_id) REFERENCES agent_drafts(id),
 FOREIGN KEY(quote_id) REFERENCES quotes(id), FOREIGN KEY(order_id) REFERENCES orders(id)
);
