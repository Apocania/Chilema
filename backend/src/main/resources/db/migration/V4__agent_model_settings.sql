CREATE TABLE agent_model_settings (
 revision BIGINT PRIMARY KEY AUTO_INCREMENT,
 enabled BOOLEAN NOT NULL DEFAULT FALSE,
 protocol VARCHAR(32) NOT NULL,
 base_url VARCHAR(500) NOT NULL,
 model VARCHAR(160) NOT NULL,
 key_cipher TEXT NULL,
 request_timeout INT NOT NULL,
 max_output_tokens INT NOT NULL,
 max_turns INT NOT NULL,
 max_tools INT NOT NULL,
 task_timeout INT NOT NULL,
 tested_at DATETIME(6) NULL,
 test_ok BOOLEAN NULL,
 test_summary VARCHAR(500) NULL,
 created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
);
