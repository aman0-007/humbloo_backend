-- =====================================================
-- 0004: NEW RANK NAMES. The hours stay the same. A rank that was renamed by hand is left alone.
-- =====================================================

UPDATE ranks r SET name = n.new_name, icon_name = n.new_icon
FROM (VALUES
    ('Neev Initiate', 'New Friend', 'user'),
    ('Spark of Change', 'Helping Hand', 'hand-helping'),
    ('Guiding Light', 'Steady Light', 'lightbulb'),
    ('Values Catalyst', 'Warm Heart', 'heart'),
    ('Neev Ambassador', 'Torchbearer', 'flame'),
    ('Neev Luminary', 'Community Pillar', 'crown'),
    ('Neev Visionary', 'Living Example', 'diamond')
) AS n (old_name, new_name, new_icon)
WHERE r.name = n.old_name;
