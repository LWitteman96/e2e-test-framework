INSERT INTO inventory.stock (product_id, available) VALUES
  ('mug',        10),  -- an ordinary purchase
  ('poster',      1),  -- buying the last one
  ('lamp',        3),  -- ordering more than there is
  ('notebook',    1),  -- two buyers, one left
  ('headphones',  0),  -- sold out from the start
  ('plant',      25);
