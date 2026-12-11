-- Each test buys its own product, so tests can run in parallel.
INSERT INTO catalog.products (id, name, description, price_cents) VALUES
  ('mug',        'Enamel mug',     'Survives a drop from any desk.',           1450),
  ('poster',     'City poster',    'A2 print on heavy paper.',                 2400),
  ('lamp',       'Desk lamp',      'Warm light, one switch, no app.',          5900),
  ('notebook',   'Dot notebook',   '160 pages that lie flat.',                 1250),
  ('headphones', 'Headphones',     'Closed back, replaceable cable.',         12900),
  ('plant',      'Desk plant',     'Forgives a missed watering or two.',       1800);
