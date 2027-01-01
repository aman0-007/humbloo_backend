-- Removes the reference seed rows inserted by migration 0003.
-- Badges that volunteers have already earned stay; otherwise their awards would be lost with them.

DELETE FROM badges WHERE name IN (
    'The First Brick', 'Halfway There!', 'The Finisher', 'SME Buddy', 'Knowledge Weaver',
    'Digital Builder', 'System Architect', 'Lens Master', 'Creative Artisan', 'Mural Maestro',
    'Core Coordinator', 'Digital Megaphone', 'Code Ninja', 'Street Picasso', 'Mindful Mentor',
    'SME Champion', 'Master Organizer', 'Consistent Contributor', 'Relentless Seva', 'Century Club',
    'The Extra Mile'
)
AND NOT EXISTS (SELECT 1 FROM user_badges ub WHERE ub.badge_id = badges.badge_id);

DELETE FROM ranks WHERE name IN (
    'Neev Initiate', 'Spark of Change', 'Guiding Light', 'Values Catalyst',
    'Neev Ambassador', 'Neev Luminary', 'Neev Visionary'
);

DELETE FROM certificate_templates
WHERE (cert_type = 'master' AND event_category IS NULL)
   OR (cert_type = 'task' AND event_category IS NULL)
   OR (cert_type = 'event' AND event_category IN (
       'Teaching & Mentorship', 'Tech & Development', 'Media & Photography',
       'Content & Design', 'Wall Painting', 'Core & Planning', 'Other'
   ));
