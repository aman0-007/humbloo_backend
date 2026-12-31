const { pool, withTransaction } = require('../../config/database');
const { badRequest, notFound } = require('../../common/errors');
const { splitCount } = require('../../common/http');
const repository = require('./volunteers.repository');
const { toColumns } = require('./volunteers.schema');
const { assertContactIsFree, sendVerification } = require('../auth/auth.service');
const timeline = require('../events/timeline.repository');
const { promoteWaitlist } = require('../attendance/waitlist');

/** Only for full admins. Coordinators get an explicit null and `is_restricted`. */
const PRIVATE_FIELDS = [
    'date_of_birth', 'gender', 'blood_group', 'residential_address', 'pincode', 'medical_conditions',
    'emergency_contact_name', 'emergency_contact_relation', 'emergency_contact_number',
];

const NEW_VOLUNTEER_IMPACT = {
    total_activities_attended: 0,
    total_hours_logged: '0.00',
    current_rank: null,
    current_rank_icon: null,
    current_rank_color: null,
    next_rank_hours: null,
    earned_badges: [],
};

async function getProfile(userId) {
    const profile = await repository.findProfile(pool, userId);
    if (!profile) throw notFound('Profile not found.');
    return profile;
}

/** Fields that are left out keep their value; empty fields are cleared. */
async function updateProfile(userId, profile) {
    const current = await getProfile(userId);
    const columns = toColumns(profile);
    const merged = { ...current, ...columns };
    if (!merged.college_name && !merged.profession) {
        throw badRequest('Profile update failed: Either College Name or Profession must be provided.');
    }
    if (!Object.keys(columns).length) throw badRequest('No valid fields provided for update.');
    return repository.update(pool, userId, columns);
}

async function getDashboard(userId) {
    const [impact, upcomingEvents, recentHistory] = await Promise.all([
        repository.dashboardStats(pool, userId),
        repository.upcomingCommitments(pool, userId),
        repository.recentHistory(pool, userId),
    ]);
    return { impact: impact || NEW_VOLUNTEER_IMPACT, upcomingEvents, recentHistory };
}

async function list(filters) {
    const raw = await repository.list(pool, filters);
    const fallbackTotal = !raw.length && filters.offset > 0 ? await repository.count(pool, filters) : 0;
    return splitCount(raw, fallbackTotal);
}

async function getDetails(userId, viewer) {
    const profile = await repository.findDetails(pool, userId);
    if (!profile) throw notFound('Volunteer not found.');
    const history = await repository.attendanceHistory(pool, userId);
    const hidden = viewer.isFullAdmin ? [] : PRIVATE_FIELDS;
    return { ...profile, ...Object.fromEntries(hidden.map((f) => [f, null])), is_restricted: hidden.length > 0, attendance_history: history };
}

/** Admin correction of name and contact details. */
async function adminUpdate(userId, { email, phoneNumber, ...profile }) {
    await assertContactIsFree({ email, phone: phoneNumber, exceptUserId: userId });
    let updated;
    try {
        updated = await repository.update(pool, userId, { ...toColumns(profile), email, phone_number: phoneNumber });
    } catch (err) {
        if (err?.code === '23505') await assertContactIsFree({ email, phone: phoneNumber, exceptUserId: userId });
        throw err;
    }
    if (!updated) throw notFound('Volunteer not found.');
    if (email && updated.is_active && !updated.email_verified_at) sendVerification(updated);
    return updated;
}

const deactivate = (userId, adminId) =>
    withTransaction(async (client) => {
        if (!(await repository.deactivate(client, userId, adminId))) throw notFound('Volunteer not found or already deactivated.');
        const lockedEvents = await repository.lockUpcomingEvents(client, userId);
        const byId = new Map(lockedEvents.map((e) => [e.event_id, e]));
        const eventIds = await repository.withdrawFromUpcoming(client, userId);
        for (const eventId of eventIds) {
            await timeline.log(client, eventId, userId, timeline.ACTIONS.withdrew);
            await promoteWaitlist(client, eventId, byId.get(eventId));
        }
    });

async function reactivate(userId) {
    if (!(await repository.reactivate(pool, userId))) throw notFound('Volunteer not found or already active.');
}

module.exports = { getProfile, updateProfile, getDashboard, list, getDetails, adminUpdate, deactivate, reactivate };
