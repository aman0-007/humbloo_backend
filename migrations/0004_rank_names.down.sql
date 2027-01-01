-- Gives the ranks the names and icons of migration 0003 again.

UPDATE ranks r SET name = n.old_name, icon_name = n.old_icon
FROM (VALUES
    ('Neev Initiate', 'New Friend', 'user'),
    ('Spark of Change', 'Helping Hand', 'zap'),
    ('Guiding Light', 'Steady Light', 'compass'),
    ('Values Catalyst', 'Warm Heart', 'flame'),
    ('Neev Ambassador', 'Torchbearer', 'award'),
    ('Neev Luminary', 'Community Pillar', 'crown'),
    ('Neev Visionary', 'Living Example', 'diamond')
) AS n (old_name, new_name, old_icon)
WHERE r.name = n.new_name;
