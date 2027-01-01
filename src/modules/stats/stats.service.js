const { pool } = require('../../config/database');
const { env } = require('../../config/env');
const repository = require('./stats.repository');
const statistics = require('./statistics.repository');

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

const average = (sum, count) => (count > 0 ? round2(sum / count) : 0);
const withAverage = (rows) => rows.map((r) => ({ ...r, hours: round2(r.hours), average_hours: average(r.hours, r.volunteers) }));

/** Everything for the statistics page of organisers. */
async function getStatistics() {
    const [
        people, genders, ages, colleges, cities, bloodGroups, interests, months, outings, tasks, certificates, badges, topOutings,
        categories, ranks, topVolunteers,
    ] = await Promise.all([
        statistics.people(pool), statistics.byGender(pool), statistics.byAge(pool), statistics.byCollege(pool), statistics.byCity(pool),
        statistics.byBloodGroup(pool), statistics.interests(pool), statistics.months(pool), statistics.outings(pool), statistics.tasks(pool),
        statistics.certificates(pool), statistics.badges(pool), statistics.topOutings(pool),
        repository.impactByCategory(pool), repository.rankDistribution(pool), repository.topVolunteers(pool),
    ]);
    const { hours_of_everybody: hoursOfEverybody, hours, median_hours: medianHours, ...counts } = people;
    return {
        generated_at: new Date().toISOString(),
        people: {
            ...counts,
            active_percent: percent(counts.active_volunteers, counts.volunteers),
            returning_percent: percent(counts.returning_volunteers, counts.active_volunteers),
        },
        hours: {
            total: round2(hoursOfEverybody),
            average_per_volunteer: average(hours, counts.volunteers),
            average_per_active_volunteer: average(hours, counts.active_volunteers),
            median_per_active_volunteer: round2(medianHours),
            average_per_activity: average(hours, counts.activities),
        },
        outings: {
            ...outings,
            average_people: round2(outings.average_people),
            attendance_percent: percent(outings.present, outings.present + outings.absent),
            filled_percent: percent(outings.present, outings.people_needed),
        },
        tasks: { ...tasks, hours: round2(tasks.hours), completed_percent: percent(tasks.completed, tasks.total - tasks.cancelled) },
        certificates,
        genders: withAverage(genders),
        age_groups: withAverage(ages),
        colleges: withAverage(colleges),
        cities: withAverage(cities),
        blood_groups: bloodGroups.map(({ name, volunteers }) => ({ name, volunteers })),
        interests,
        months: months.map((m) => ({ ...m, hours: round2(m.hours) })),
        categories: categories.map((c) => ({
            name: c.category, outings: c.events_count, participations: c.volunteer_participations, hours: round2(c.hours_logged),
        })),
        ranks: ranks.map((r) => ({ name: r.rank_name, min_hours: r.min_hours, volunteers: r.volunteer_count })),
        badges,
        top_volunteers: topVolunteers.map((v) => ({
            user_id: v.user_id, name: `${v.first_name} ${v.last_name}`, hours: Number(v.total_hours_logged), activities: Number(v.total_activities_attended),
        })),
        top_outings: topOutings.map((o) => ({ ...o, hours: round2(o.hours) })),
    };
}

module.exports = { getPublicImpact, getAdminDashboard, getStatistics };
