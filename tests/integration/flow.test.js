/** The life of an event, from publishing to certificates and badges, and what corrections do to them. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pool, useApi, request, createVolunteer, createAdmin, createEvent, eventInput, moveEvent, signUp, inDays } = require('../helpers/api');

useApi();

const attendance = (admin, eventId, volunteer, body) =>
    request('PUT', `/api/admin/events/${eventId}/attendance`, { token: admin.token, body: { volunteer_id: volunteer.userId, ...body } });
const act = (admin, eventId, action) => request('POST', `/api/admin/events/${eventId}/${action}`, { token: admin.token });
const remove = (admin, eventId) => request('DELETE', `/api/admin/events/${eventId}`, { token: admin.token });

/** What the volunteer sees: hours, activities, badges and certificate types. */
async function awards(volunteer) {
    const { impact } = (await request('GET', '/api/volunteer/dashboard', { token: volunteer.token })).body.data;
    const certificates = (await request('GET', '/api/volunteer/certificates', { token: volunteer.token })).body.data;
    return {
        hours: Number(impact.total_hours_logged),
        activities: Number(impact.total_activities_attended),
        badges: impact.earned_badges.map((b) => b.name).sort(),
        certificates: certificates.map((c) => c.type).sort(),
    };
}
const NOTHING = { hours: 0, activities: 0, badges: [], certificates: [] };

/** An event from yesterday with these volunteers signed up. */
async function pastEvent(admin, volunteers, overrides) {
    const id = await createEvent(admin, overrides);
    for (const v of volunteers) await signUp(v, id);
    await moveEvent(id, { date: inDays(-1) });
    return id;
}

test('an event goes live only when people can still sign up', async () => {
    const [admin, volunteer] = [await createAdmin(), await createVolunteer()];
    const create = (body) => request('POST', '/api/admin/events', { token: admin.token, body: eventInput(body) });
    assert.match((await create({ registration_deadline: `${inDays(-1)}T10:00` })).body.message, /deadline cannot be in the past/);

    const id = await createEvent(admin, {}, { publish: false });
    assert.equal((await request('GET', `/api/public/events/${id}`)).status, 404, 'a draft is not public');
    assert.equal((await signUp(volunteer, id)).status, 400, 'a draft takes no registrations');

    await pool.query(`UPDATE events SET registration_deadline = CURRENT_TIMESTAMP - INTERVAL '1 hour' WHERE event_id = $1`, [id]);
    assert.match((await act(admin, id, 'publish')).body.message, /deadline/);
    const put = (body) => request('PUT', `/api/admin/events/${id}`, { token: admin.token, body });
    assert.equal((await put({ title: 'Renamed' })).status, 200, 'an old deadline does not block other edits');
    assert.equal((await put({ registration_deadline: null })).status, 200);
    assert.equal((await act(admin, id, 'publish')).status, 200);
    assert.equal((await request('GET', `/api/public/events/${id}`)).body.data.registration_open, true);
    assert.equal((await signUp(volunteer, id)).status, 200);
});

test('hours and badges come with check-out, the certificate with completion', async () => {
    const [admin, volunteer] = [await createAdmin(), await createVolunteer()];
    const id = await createEvent(admin);
    await signUp(volunteer, id);
    assert.equal((await attendance(admin, id, volunteer, { status: 'present', hours_logged: 24 })).status, 400, 'not before the event');
    assert.deepEqual(await awards(volunteer), NOTHING);

    await moveEvent(id, { date: inDays(0), start: '00:00', end: '23:59' });
    const { token } = (await request('GET', `/api/admin/events/${id}/qr-token?type=checkin`, { token: admin.token })).body.data;
    assert.equal((await request('POST', '/api/volunteer/events/check-in', { token: volunteer.token, body: { token } })).status, 200);
    assert.deepEqual(await awards(volunteer), NOTHING, 'checking in alone earns nothing');
    assert.match(
        (await request('PUT', `/api/admin/events/${id}`, { token: admin.token, body: { event_date: inDays(5) } })).body.message,
        /already checked in/
    );

    await moveEvent(id, { date: inDays(-1) });
    await pool.query(`UPDATE attendance SET check_in_time = $2 WHERE event_id = $1`, [id, `${inDays(-1)}T10:00:00+05:30`]);
    assert.equal((await act(admin, id, 'complete')).status, 200);
    const earned = { hours: 3, activities: 1, badges: ['The First Brick'], certificates: ['event'] };
    assert.deepEqual(await awards(volunteer), earned, 'who forgot to check out gets the time until the end');

    await attendance(admin, id, volunteer, { status: 'absent' });
    assert.deepEqual(await awards(volunteer), NOTHING, 'a correction takes everything back');
    const feed = async () => (await request('GET', '/api/volunteer/feed?limit=100', { token: volunteer.token })).body.data.filter((f) => /First Brick/.test(f.action));
    assert.equal((await feed()).length, 0);
    await attendance(admin, id, volunteer, { status: 'present' });
    assert.deepEqual(await awards(volunteer), earned);
    assert.equal((await feed()).length, 1);
});

test('deleting a completed event keeps what volunteers earned; an unfinished one never counts', async () => {
    const [admin, volunteer] = [await createAdmin(), await createVolunteer()];
    const impact = async () => (await request('GET', '/api/public/impact-stats')).body.data;
    for (let i = 0; i < 3; i += 1) {
        const id = await pastEvent(admin, [volunteer], { category: 'Wall Painting' });
        await attendance(admin, id, volunteer, { status: 'present', hours_logged: 20 });
        await act(admin, id, 'complete');
    }
    const before = await awards(volunteer);
    assert.deepEqual([before.hours, before.certificates], [60, ['event', 'event', 'event', 'master']]);
    const statistics = await impact();

    const { rows } = await pool.query(`SELECT event_id FROM attendance WHERE volunteer_id = $1 LIMIT 1`, [volunteer.userId]);
    assert.equal((await remove(admin, rows[0].event_id)).status, 200);
    assert.deepEqual(await awards(volunteer), before);
    assert.deepEqual(await impact(), statistics);

    const unfinished = await pastEvent(admin, [volunteer]);
    await attendance(admin, unfinished, volunteer, { status: 'present' });
    assert.equal((await awards(volunteer)).hours, 63);
    await remove(admin, unfinished);
    assert.deepEqual(await awards(volunteer), before);
});

test('an event without an end result gives no certificates', async () => {
    const [admin, volunteer, other] = [await createAdmin(), await createVolunteer(), await createVolunteer()];
    const id = await pastEvent(admin, [volunteer, other]);
    await attendance(admin, id, volunteer, { status: 'present' });
    await act(admin, id, 'cancel');
    const after = await awards(volunteer);
    assert.deepEqual([after.hours, after.certificates], [3, []], 'work done before the cancellation counts as hours');
    assert.match((await attendance(admin, id, other, { status: 'present' })).body.message, /did not take place/);
});

test('admins cannot overbook an event or reopen the list of a completed one', async () => {
    const [admin, a, b] = [await createAdmin(), await createVolunteer(), await createVolunteer()];
    const id = await createEvent(admin, { max_volunteers: 1 });
    await signUp(a, id);
    await signUp(b, id);
    assert.match((await attendance(admin, id, b, { status: 'registered' })).body.message, /full/);
    await moveEvent(id, { date: inDays(-1) });
    await attendance(admin, id, a, { status: 'present' });
    assert.equal((await attendance(admin, id, b, { status: 'present' })).status, 200, 'a helper from the waitlist who came anyway counts');
    await act(admin, id, 'complete');
    for (const status of ['registered', 'waitlisted']) assert.equal((await attendance(admin, id, a, { status })).status, 400);
});

test('changing the category moves category badges', async () => {
    const [admin, volunteer] = [await createAdmin(), await createVolunteer()];
    const id = await pastEvent(admin, [volunteer], { category: 'Wall Painting' });
    await attendance(admin, id, volunteer, { status: 'present', hours_logged: 10 });
    assert.deepEqual((await awards(volunteer)).badges, ['Mural Maestro', 'The First Brick']);
    await request('PUT', `/api/admin/events/${id}`, { token: admin.token, body: { category: 'Tech & Development' } });
    assert.deepEqual((await awards(volunteer)).badges, ['Digital Builder', 'The First Brick']);
});

test('events with the same volunteers can be completed at the same moment', async () => {
    const admin = await createAdmin();
    const volunteers = await Promise.all(Array.from({ length: 12 }, () => createVolunteer()));
    for (let round = 0; round < 4; round += 1) {
        // Signed up in opposite order, which is the worst case for locking.
        const first = await pastEvent(admin, volunteers);
        const second = await pastEvent(admin, [...volunteers].reverse());
        await pool.query(
            `UPDATE attendance a SET status = 'present', check_in_time = (e.event_date + e.start_time) AT TIME ZONE 'Asia/Kolkata'
             FROM events e WHERE e.event_id = a.event_id AND a.event_id = ANY($1)`,
            [[first, second]]
        );
        const results = await Promise.all([act(admin, first, 'complete'), act(admin, second, 'complete')]);
        assert.deepEqual(results.map((r) => r.status), [200, 200]);
    }
    for (const v of volunteers) assert.equal((await awards(v)).hours, 24);
});
