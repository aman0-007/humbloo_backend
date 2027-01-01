-- =====================================================
-- 0005: THE OLD NAME "NEEV" DISAPPEARS from badges and certificates. Texts that were changed by hand are left alone.
-- =====================================================

UPDATE badges b SET description = n.new_text
FROM (VALUES
    ('The First Brick', 'Completed your very first Neev task or event.', 'Completed your very first task or outing.'),
    ('The Finisher', 'Successfully completed the 60-hour Neev program requirement.', 'Successfully completed the 60-hour requirement.'),
    ('Digital Builder', 'Contributed 10 hours to building the Neev student tracking platform.', 'Contributed 10 hours to building the student tracking platform.'),
    ('Lens Master', 'Covered 3 events as the official Neev photographer.', 'Covered 3 events as the official photographer.'),
    ('Creative Artisan', 'Designed content or graphics for 5 different Neev tasks.', 'Designed content or graphics for 5 different tasks.'),
    ('Core Coordinator', 'Planned and executed 5 organizational tasks for the Neev initiative.', 'Planned and executed 5 organizational tasks.'),
    ('Code Ninja', 'Logged 40+ hours developing the Neev tracking platform.', 'Logged 40+ hours developing the tracking platform.'),
    ('Century Club', 'Logged a massive 100 hours in the Neev program.', 'Logged a massive 100 hours of seva.')
) AS n (name, old_text, new_text)
WHERE b.name = n.name AND b.description = n.old_text;

UPDATE certificate_templates SET template_text = REPLACE(template_text, 'completing the core Neev community service requirement', 'completing the core community service requirement') WHERE cert_type = 'master';

-- Certificates that were already issued keep their date and number
UPDATE certificates SET description = REPLACE(description, 'completing the core Neev community service requirement', 'completing the core community service requirement') WHERE type = 'master';
