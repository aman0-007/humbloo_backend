const { pool } = require('../../config/database');
const { env } = require('../../config/env');
const repository = require('./stats.repository');

const IMPACT_CACHE_MS = env.nodeEnv === 'test' ? 0 : 15_000;
let impactCache = { data: null, expiresAt: 0 };
let impactInFlight = null;

const round2 = (value) => Math.round(value * 100) / 100;
const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** Numbers for the public impact page. */
async function loadPublicImpact() {
    const [s, categories, ranks] = await Promise.all([
        repository.impactSummary(pool),
        repository.impactByCategory(pool),
        repository.rankDistribution(pool),
    ]);
    return {
        overview: {
            total_seva_hours_logged: round2(s.event_hours + s.task_hours),
            event_hours_logged: s.event_hours,
            task_hours_logged: s.task_hours,
            total_registered_volunteers: s.total_volunteers,
            active_volunteers_count: s.active_volunteers,
            volunteer_engagement_rate_percent: percent(s.active_volunteers, s.total_volunteers),
            total_activities_completed: s.events_completed + s.tasks_completed,
            total_certificates_issued: s.certificates,
        },
        events: {
            total_events_conducted: s.events_completed,
            total_events_scheduled: s.events_created,
            active_published_events: s.events_active,
            total_volunteer_attendances: s.attendances,
            total_event_registrations: s.registrations,
        },
        tasks: {
            total_tasks_completed: s.tasks_completed,
            total_tasks_assigned: s.tasks_created,
            task_completion_rate_percent: percent(s.tasks_completed, s.tasks_created),
        },
        certificates_and_recognition: {
            total_certificates_awarded: s.certificates,
            master_certificates_60hr_milestone: s.master_certificates,
            event_certificates: s.event_certificates,
            task_certificates: s.task_certificates,
            total_badges_earned_by_volunteers: s.badges,
        },
        impact_by_category: categories.map((c) => ({ ...c, hours_logged: round2(c.hours_logged) })),
        volunteer_rank_distribution: ranks,
    };
}

async function getPublicImpact() {
    if (IMPACT_CACHE_MS <= 0) return loadPublicImpact();
    if (impactCache.data && Date.now() < impactCache.expiresAt) return impactCache.data;
    if (!impactInFlight) {
        impactInFlight = loadPublicImpact()
            .then((data) => {
                impactCache = { data, expiresAt: Date.now() + IMPACT_CACHE_MS };
                return data;
            })
            .finally(() => {
                impactInFlight = null;
            });
    }
    return impactInFlight;
}

async function getAdminDashboard() {
    const [overview, topVolunteers, upcomingEvents, recentActivity] = await Promise.all([
        repository.adminOverview(pool),
        repository.topVolunteers(pool),
        repository.upcomingEvents(pool),
        repository.recentActivity(pool),
    ]);
    return { overview, topVolunteers, upcomingEvents, recentActivity };
}

module.exports = { getPublicImpact, getAdminDashboard };
