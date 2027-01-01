-- =====================================================
-- 0003: REFERENCE SEED DATA (Certificate Templates, Ranks, Badges). Rows that already exist are kept.
-- =====================================================

INSERT INTO certificate_templates (cert_type, event_category, template_text) VALUES
('master', NULL, '<p class="cert-text">in recognition of their outstanding overall dedication, logging <strong style="color: #0F172A;">{{hours}} verified hours</strong> and completing the core Neev community service requirement.</p>'),
('task', NULL, '<p class="cert-text">for taking initiative, showing great accountability, and successfully delivering the critical organizational task: <br><strong style="color: #0F172A; font-size: 1.1em;">"{{title}}"</strong>.</p>'),
('event', 'Teaching & Mentorship', '<p class="cert-text">for their invaluable guidance, patience, and mentorship provided to scholarship students during the <strong style="color: #0F172A;">{{title}}</strong> initiative.</p>'),
('event', 'Tech & Development', '<p class="cert-text">for their technical excellence and code contributions towards building the <strong style="color: #0F172A;">{{title}}</strong> platform.</p>'),
('event', 'Media & Photography', '<p class="cert-text">for capturing the spirit of our community through exceptional visual coverage of the <strong style="color: #0F172A;">{{title}}</strong>.</p>'),
('event', 'Content & Design', '<p class="cert-text">for their creative vision and design contributions powering the <strong style="color: #0F172A;">{{title}}</strong> initiative.</p>'),
('event', 'Wall Painting', '<p class="cert-text">for their artistic effort and hard work in beautifying community spaces during the <strong style="color: #0F172A;">{{title}}</strong> drive.</p>'),
('event', 'Core & Planning', '<p class="cert-text">for their exceptional leadership and organizational skills executing the <strong style="color: #0F172A;">{{title}}</strong>.</p>'),
('event', 'Other', '<p class="cert-text">for their active participation and successful completion of the <strong style="color: #0F172A;">{{title}}</strong> initiative.</p>')
ON CONFLICT DO NOTHING;

INSERT INTO ranks (name, min_hours, icon_name, color_hex) VALUES
('Neev Initiate', 0, 'user', '#94A3B8'),
('Spark of Change', 15, 'zap', '#FBBF24'),
('Guiding Light', 30, 'compass', '#34D399'),
('Values Catalyst', 45, 'flame', '#F43F5E'),
('Neev Ambassador', 60, 'award', '#8B5CF6'),
('Neev Luminary', 80, 'crown', '#F59E0B'),
('Neev Visionary', 100, 'diamond', '#06B6D4')
ON CONFLICT DO NOTHING;

INSERT INTO badges (name, description, icon_name, target_category, criteria_metric, criteria_value) VALUES
('The First Brick', 'Completed your very first Neev task or event.', 'check-circle', NULL, 'events_count', 1),
('Halfway There!', 'Logged 30 hours. You are halfway to your college requirement!', 'star', NULL, 'hours', 30),
('The Finisher', 'Successfully completed the 60-hour Neev program requirement.', 'flag', NULL, 'hours', 60),
('SME Buddy', 'Mentored scholarship students for 10 hours.', 'book-open', 'Teaching & Mentorship', 'hours', 10),
('Knowledge Weaver', 'Dedicated 25+ hours to resolving student doubts and mobile addiction counseling.', 'heart-handshake', 'Teaching & Mentorship', 'hours', 25),
('Digital Builder', 'Contributed 10 hours to building the Neev student tracking platform.', 'code', 'Tech & Development', 'hours', 10),
('System Architect', 'Logged 25+ hours writing code and managing tech data.', 'cpu', 'Tech & Development', 'hours', 25),
('Lens Master', 'Covered 3 events as the official Neev photographer.', 'camera', 'Media & Photography', 'events_count', 3),
('Creative Artisan', 'Designed content or graphics for 5 different Neev tasks.', 'palette', 'Content & Design', 'events_count', 5),
('Mural Maestro', 'Dedicated 10 hours to beautifying spaces through wall painting.', 'paint-bucket', 'Wall Painting', 'hours', 10),
('Core Coordinator', 'Planned and executed 5 organizational tasks for the Neev initiative.', 'clipboard-list', 'Core & Planning', 'events_count', 5),
('Digital Megaphone', 'Managed social media or content for 10 activities.', 'share-2', 'Content & Design', 'events_count', 10),
('Code Ninja', 'Logged 40+ hours developing the Neev tracking platform.', 'terminal-square', 'Tech & Development', 'hours', 40),
('Street Picasso', 'Transformed communities with 20+ hours of wall painting.', 'brush', 'Wall Painting', 'hours', 20),
('Mindful Mentor', 'Dedicated 20 hours to ethics counseling and study focus sessions.', 'brain-circuit', 'Teaching & Mentorship', 'hours', 20),
('SME Champion', 'Attended 10 different mentorship sessions with scholarship students.', 'users', 'Teaching & Mentorship', 'events_count', 10),
('Master Organizer', 'Planned, assigned, and executed 15 core tasks.', 'layers', 'Core & Planning', 'events_count', 15),
('Consistent Contributor', 'Completed 10 total activities (Tasks or Events).', 'activity', NULL, 'events_count', 10),
('Relentless Seva', 'Completed 25 total activities. Your dedication is unmatched!', 'flame', NULL, 'events_count', 25),
('Century Club', 'Logged a massive 100 hours in the Neev program.', 'trophy', NULL, 'hours', 100),
('The Extra Mile', 'Reached 75 hours, going 15 hours beyond the college requirement.', 'rocket', NULL, 'hours', 75)
ON CONFLICT DO NOTHING;
