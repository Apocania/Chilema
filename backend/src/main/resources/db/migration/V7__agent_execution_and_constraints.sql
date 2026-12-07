ALTER TABLE agent_tool_calls ADD COLUMN outcome VARCHAR(16) NOT NULL DEFAULT 'SUCCEEDED';
ALTER TABLE agent_conversations ADD COLUMN budget BIGINT NULL CHECK(budget>=0),
 ADD COLUMN constraints_version BIGINT NOT NULL DEFAULT 0;
ALTER TABLE agent_drafts ADD COLUMN constraints_version BIGINT NOT NULL DEFAULT 0;
