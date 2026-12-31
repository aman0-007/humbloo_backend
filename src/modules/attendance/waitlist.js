const events = require('../events/events.repository');
const timeline = require('../events/timeline.repository');
const attendance = require('./attendance.repository');

/**
 * Give free places to the people waiting, oldest first. Safe to call after any
 * change that may free a place. Must run inside the caller's transaction.
 */
async function promoteWaitlist(client, eventId, lockedEvent = null) {
    const event = lockedEvent || (await events.lock(client, eventId));
    const now = event?.db_now || new Date();
    if (!event || event.status !== 'published' || now >= event.starts_at) return [];

    const registered = await events.countRegistered(client, eventId);
    const places = event.max_volunteers == null ? null : event.max_volunteers - registered;
    if (places !== null && places <= 0) return [];

    const promoted = await attendance.promoteOldestWaitlisted(client, eventId, places);
    for (const userId of promoted) await timeline.log(client, eventId, userId, timeline.ACTIONS.promoted);
    return promoted;
}

module.exports = { promoteWaitlist };
