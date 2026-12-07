CREATE TABLE user_profile_state (
 user_id BIGINT PRIMARY KEY, control_revision BIGINT NOT NULL DEFAULT 0,
 projection_revision BIGINT NOT NULL DEFAULT 0, learning_enabled BOOLEAN NOT NULL DEFAULT TRUE,
 personalization_enabled BOOLEAN NOT NULL DEFAULT TRUE,
 data_origin VARCHAR(16) NOT NULL DEFAULT 'REAL_USAGE',
 learning_after_seq BIGINT NOT NULL DEFAULT 0, learning_until_seq BIGINT NULL,
 history_after_event_id BIGINT NOT NULL DEFAULT 0,
 projected_event_seq BIGINT NOT NULL DEFAULT 0, projected_at DATETIME(6) NULL,
 updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE profile_features (
 id CHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL, feature_key VARCHAR(40) NOT NULL,
 feature_value VARCHAR(160) NOT NULL, scene VARCHAR(20) NOT NULL DEFAULT 'ALL',
 source_type VARCHAR(16) NOT NULL, score DOUBLE NOT NULL DEFAULT 0,
 confidence DOUBLE NOT NULL DEFAULT 0, evidence_count INT NOT NULL DEFAULT 0,
 observed_at DATETIME(6) NOT NULL, expires_at DATETIME(6) NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE,
 UNIQUE(user_id,feature_key,feature_value,scene,source_type),
 INDEX(user_id,active,scene), FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE profile_feature_evidence (
 feature_id CHAR(36) NOT NULL, source_type VARCHAR(16) NOT NULL, source_id CHAR(36) NOT NULL,
 contribution DOUBLE NOT NULL, occurred_at DATETIME(6) NOT NULL,
 PRIMARY KEY(feature_id,source_type,source_id),
 FOREIGN KEY(feature_id) REFERENCES profile_features(id) ON DELETE CASCADE
);
CREATE TABLE profile_revisions (
 user_id BIGINT NOT NULL, revision BIGINT NOT NULL, operation VARCHAR(40) NOT NULL,
 affected_key VARCHAR(40) NULL, boundary_seq BIGINT NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 PRIMARY KEY(user_id,revision), FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE profile_suppressions (
 user_id BIGINT NOT NULL, scope VARCHAR(24) NOT NULL, feature_key VARCHAR(40) NOT NULL,
 feature_value VARCHAR(160) NOT NULL, scene VARCHAR(20) NOT NULL DEFAULT 'ALL',
 blocked BOOLEAN NOT NULL DEFAULT TRUE, after_seq BIGINT NOT NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 PRIMARY KEY(user_id,scope,feature_key,feature_value,scene),
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE memory_items (
 id CHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL, kind VARCHAR(32) NOT NULL,
 summary VARCHAR(600) NOT NULL, value_json JSON NOT NULL,
 source_type VARCHAR(16) NOT NULL, source_id CHAR(36) NOT NULL,
 observed_at DATETIME(6) NOT NULL, expires_at DATETIME(6) NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE,
 created_revision BIGINT NOT NULL,
 UNIQUE(user_id,kind,source_id), INDEX(user_id,active,observed_at),
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE preference_proposals (
 id CHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL, run_id CHAR(36) NOT NULL,
 source_message_id BIGINT NOT NULL, feature_key VARCHAR(40) NOT NULL,
 feature_value VARCHAR(160) NOT NULL, scene VARCHAR(20) NOT NULL DEFAULT 'ALL',
 base_revision BIGINT NOT NULL, state VARCHAR(20) NOT NULL DEFAULT 'PENDING',
 expires_at DATETIME(6) NOT NULL, confirmation_key VARCHAR(100) NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 UNIQUE(user_id,source_message_id,feature_key,feature_value,scene),
 UNIQUE(user_id,confirmation_key), INDEX(user_id,state),
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(run_id) REFERENCES agent_runs(id),
 FOREIGN KEY(source_message_id) REFERENCES agent_events(id)
);
CREATE TABLE agent_skill_loads (
 run_id CHAR(36) NOT NULL, skill_id VARCHAR(64) NOT NULL,
 version VARCHAR(40) NOT NULL, content_hash CHAR(64) NOT NULL,
 purpose VARCHAR(200) NOT NULL, loaded_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 PRIMARY KEY(run_id,skill_id), FOREIGN KEY(run_id) REFERENCES agent_runs(id)
);
ALTER TABLE agent_runs ADD COLUMN profile_revision BIGINT NOT NULL DEFAULT 0;
ALTER TABLE agent_cards ADD COLUMN profile_revision BIGINT NOT NULL DEFAULT 0;
