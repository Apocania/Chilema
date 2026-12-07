ALTER TABLE products
 ADD COLUMN spice_level TINYINT NULL CHECK(spice_level BETWEEN 0 AND 3),
 ADD COLUMN ingredients JSON NULL,
 ADD COLUMN ingredients_known BOOLEAN NOT NULL DEFAULT FALSE,
 ADD COLUMN attributes_version BIGINT NOT NULL DEFAULT 1;

-- Declared recipes for the simulated catalog, never inferred from free-form merchant text.
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('鸡肉','大米','大豆','小麦','蔬菜') WHERE id=101;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('番茄','鸡蛋','大米','蔬菜') WHERE id=102;
UPDATE products SET spice_level=2,ingredients_known=TRUE,ingredients=JSON_ARRAY('牛肉','青椒','辣椒','大米') WHERE id=103;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('菌菇','鸡肉') WHERE id=104;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('鸡肉','糙米','南瓜','蔬菜','芝麻') WHERE id=201;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('蔬菜','玉米','番茄','藜麦','坚果') WHERE id=202;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('小麦','牛油果','鸡蛋','乳制品') WHERE id=203;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('番茄','鸡蛋','小麦','蔬菜') WHERE id=301;
UPDATE products SET spice_level=1,ingredients_known=TRUE,ingredients=JSON_ARRAY('牛肉','辣椒','小麦') WHERE id=302;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('葱','大豆','小麦') WHERE id=303;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('茉莉茶','乳制品') WHERE id=401;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('青柠','茶') WHERE id=402;
UPDATE products SET spice_level=0,ingredients_known=TRUE,ingredients=JSON_ARRAY('小麦','鸡蛋','乳制品') WHERE id=403;

ALTER TABLE behavior_events ADD COLUMN event_seq BIGINT NOT NULL AUTO_INCREMENT UNIQUE,
 ADD INDEX behavior_user_sequence(user_id,event_seq);
ALTER TABLE agent_conversations ADD COLUMN meal_constraints JSON NULL;
