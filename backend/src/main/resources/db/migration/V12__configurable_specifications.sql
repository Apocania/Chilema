ALTER TABLE products
 ADD COLUMN spec_groups JSON NULL,
 ADD COLUMN spec_version BIGINT NOT NULL DEFAULT 0;

ALTER TABLE skus
 ADD COLUMN spec_values JSON NULL,
 ADD COLUMN combination_key CHAR(64) NULL,
 ADD COLUMN sellable BOOLEAN NOT NULL DEFAULT TRUE,
 ADD UNIQUE KEY uq_product_combination (product_id, combination_key);

-- Historical snapshots remain intact. Product-level spice no longer drives inference.
UPDATE profile_features SET active=FALSE WHERE feature_key='SPICE' AND source_type='INFERRED';
UPDATE memory_items m JOIN profile_features f ON m.source_type='FEATURE' AND m.source_id=f.id
 SET m.active=FALSE WHERE f.feature_key='SPICE' AND f.source_type='INFERRED';
