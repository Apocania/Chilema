-- Provider keys belong only to the current Python process. Old ciphertext is not migrated.
ALTER TABLE agent_model_settings DROP COLUMN key_cipher,
 ADD COLUMN credential_ref VARCHAR(64) NOT NULL DEFAULT '';
