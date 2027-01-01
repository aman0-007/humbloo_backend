const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pool, useApi, request, createVolunteer, createAdmin, createEvent, eventInput, moveEvent, signUp, inDays } = require('../helpers/api');
const { soundNumber, ticketSecret } = require('../../src/modules/attendance/sound');

useApi();

const adminGet = async (admin, id) => (await request('GET', `/api/admin/events/${id}`, { token: admin.token })).body.data;
const statusOf = async (volunteer, id) =>
    (await request('GET', '/api/volunteer/events', { token: volunteer.token })).body.data.find((e) => e.event_id === id);
const withdraw = (volunteer, id) => request('POST', `/api/volunteer/events/${id}/withdraw`, { token: volunteer.token });

test('create, edit and publish an event', async () => {
    const admin = await createAdmin();
    const post = (body) => request('POST', '/api/admin/events', { token: admin.token, body });
    assert.equal((await post(eventInput({ event_date: inDays(-1) }))).status, 400);
    assert.equal((await post(eventInput({ google_maps_link: 'javascript:alert(1)' }))).status, 400);
    assert.equal((await post(eventInput({ title: '' }))).body.message, 'Title is required.');

    const id = await createEvent(admin, { description: 'Bring gloves', registration_deadline: `${inDays(3)}T09:00` }, { publish: false });
    const put = (body) => request('PUT', `/api/admin/events/${id}`, { token: admin.token, body });
    const edited = await put({ title: 'New title' });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.data.description, 'Bring gloves', 'fields that are not sent stay unchanged');
    assert.equal(edited.body.data.event_date, inDays(3));
    assert.equal(edited.body.data.registration_deadline, new Date(`${inDays(3)}T09:00:00+05:30`).toISOString());
    assert.equal((await put({ end_time: '09:00' })).status, 400);
    assert.equal((await request('POST', `/api/admin/events/${id}/complete`, { token: admin.token })).status, 400);
    assert.equal((await request('POST', `/api/admin/events/${id}/publish`, { token: admin.token })).status, 200);
});

test('admin list: filters, search and pagination', async () => {
    const admin = await createAdmin();
    const ongoing = await createEvent(admin, { title: 'Ongoing 100% fun' });
    await moveEvent(ongoing, { date: inDays(-1) });
    const list = async (query) => (await request('GET', `/api/admin/events?${query}`, { token: admin.token })).body;
    assert.ok((await list('status=ongoing')).data.some((e) => e.event_id === ongoing && e.has_ended));
    assert.ok((await list('status=upcoming')).data.every((e) => e.dynamic_status === 'upcoming'));
    assert.equal((await list('search=100%25')).data.length, 1);
    const page = await list('limit=1&offset=1');
    assert.equal(page.data.length, 1);
    assert.equal(page.pagination.currentPage, 2);
    assert.equal((await list('limit=-5&offset=abc')).success, true);
    assert.equal((await list('status=bogus')).success, false);
});

test('waitlist: joining, promotion on withdrawal, and signing up again', async () => {
    const [admin, a, b, c] = [await createAdmin(), await createVolunteer(), await createVolunteer(), await createVolunteer()];
    const id = await createEvent(admin, { max_volunteers: 1 });
    assert.equal((await signUp(a, id)).body.data.status, 'registered');
    const second = await signUp(b, id);
    assert.equal(second.body.data.status, 'waitlisted');
    assert.match(second.body.message, /waitlist/);
    await signUp(c, id);
    assert.equal((await signUp(a, id)).status, 400);
    assert.equal((await statusOf(c, id)).is_full, true);

    assert.equal((await withdraw(a, id)).status, 200);
    assert.equal((await statusOf(b, id)).user_registration_status, 'registered', 'first in line gets the place');
    assert.equal((await statusOf(c, id)).user_registration_status, 'waitlisted');

    assert.equal((await signUp(a, id)).body.data.status, 'waitlisted', 'rejoining goes to the back of the line');
    await withdraw(b, id);
    assert.equal((await statusOf(c, id)).user_registration_status, 'registered');
    assert.equal((await statusOf(a, id)).user_registration_status, 'waitlisted');
});

test('raising the limit or deactivating a volunteer also frees places', async () => {
    const [admin, a, b, c] = [await createAdmin(), await createVolunteer(), await createVolunteer(), await createVolunteer()];
    const id = await createEvent(admin, { max_volunteers: 1 });
    for (const v of [a, b, c]) await signUp(v, id);
    const put = (body) => request('PUT', `/api/admin/events/${id}`, { token: admin.token, body });
    await put({ max_volunteers: 2 });
    assert.equal((await statusOf(b, id)).user_registration_status, 'registered');
    assert.match((await put({ max_volunteers: 1 })).body.message, /already registered/);
    await request('DELETE', `/api/admin/volunteers/${a.userId}`, { token: admin.token });
    assert.equal((await statusOf(c, id)).user_registration_status, 'registered');
});

test('simultaneous sign-ups never exceed the limit', async () => {
    const admin = await createAdmin();
    const volunteers = await Promise.all(Array.from({ length: 6 }, () => createVolunteer()));
    const id = await createEvent(admin, { max_volunteers: 2, volunteers_needed: 2 });
    const results = await Promise.all(volunteers.map((v) => signUp(v, id)));
    assert.equal(results.filter((r) => r.body.data.status === 'registered').length, 2);
    assert.equal(results.filter((r) => r.body.data.status === 'waitlisted').length, 4);
});

test('no registration after the deadline or the start; withdrawal closes 30 minutes before', async () => {
    const [admin, a, b] = [await createAdmin(), await createVolunteer(), await createVolunteer()];
    const id = await createEvent(admin);
    await signUp(a, id);
    await pool.query(`UPDATE events SET registration_deadline = CURRENT_TIMESTAMP - INTERVAL '1 minute' WHERE event_id = $1`, [id]);
    assert.match((await signUp(b, id)).body.message, /deadline/);
    await moveEvent(id, { date: inDays(0), start: '00:00', end: '23:59' });
    assert.match((await signUp(b, id)).body.message, /started/);
    assert.equal((await statusOf(a, id)).can_withdraw, false);
    assert.match((await withdraw(a, id)).body.message, /30 minutes/);
});

test('check-in and check-out with QR codes', async () => {
    const [admin, a, stranger] = [await createAdmin(), await createVolunteer(), await createVolunteer()];
    const id = await createEvent(admin);
    await signUp(a, id);
    const qr = (type) => request('GET', `/api/admin/events/${id}/qr-token?type=${type}`, { token: admin.token });
    assert.match((await qr('checkin')).body.message, /opens 30 minutes before/);

    await moveEvent(id, { date: inDays(0), start: '00:00', end: '23:59' });
    const checkin = (await qr('checkin')).body.data.token;
    await qr('checkin');
    const scan = (volunteer, action, token) => request('POST', `/api/volunteer/events/check-${action}`, { token: volunteer.token, body: { token } });
    const bad = await scan(a, 'in', 'garbage');
    assert.equal(bad.status, 400, 'a bad QR code must not look like an expired session');
    assert.equal((await scan(a, 'out', checkin)).body.code, 'QR_WRONG_TYPE');
    assert.equal((await scan(a, 'in', a.token)).status, 400, 'a login token is not a QR code');
    assert.equal((await request('GET', '/api/auth/me', { token: checkin })).status, 401, 'a QR code is not a login token');
    assert.equal((await scan(stranger, 'in', checkin)).status, 400);
    assert.equal((await scan(a, 'in', checkin)).body.data.status, 'present');
    assert.equal((await scan(a, 'in', checkin)).status, 400);
    const checkout = (await qr('checkout')).body.data.token;
    assert.equal((await scan(a, 'out', checkout)).status, 200);
    assert.equal((await scan(a, 'out', checkout)).status, 400);

    const log = (await adminGet(admin, id)).timeline.filter((t) => t.action === 'Check-in QR Generated');
    assert.equal(log.length, 1, 'refreshing the kiosk does not flood the log');
});

test('check-in and check-out by sound', async () => {
    const [admin, a, b, stranger] = [await createAdmin(), await createVolunteer(), await createVolunteer(), await createVolunteer()];
    const id = await createEvent(admin, { max_volunteers: 1, volunteers_needed: 1 });
    await signUp(a, id);
    await signUp(b, id);
    const ticketOf = (volunteer) => request('GET', `/api/volunteer/events/${id}/sound-ticket`, { token: volunteer.token });
    const keyOf = (user) => request('GET', `/api/admin/events/${id}/sound-key`, { token: user.token });
    const hear = (type, subject_id, user = admin) => request('POST', `/api/admin/events/${id}/sound-check`, { token: user.token, body: { type, subject_id } });
    assert.match((await ticketOf(a)).body.message, /opens 30 minutes before/);
    assert.equal((await keyOf(admin)).status, 400);

    await moveEvent(id, { date: inDays(0), start: '00:00', end: '23:59' });
    assert.equal((await ticketOf(stranger)).status, 400);
    assert.equal((await ticketOf(b)).status, 400, 'no ticket from the waitlist');
    assert.equal((await keyOf(a)).status, 403, 'members never get the key of the event');
    const ticket = (await ticketOf(a)).body.data;
    const key = (await keyOf(admin)).body.data;
    assert.equal(
        ticketSecret(Buffer.from(key.secret, 'base64'), key.domainId, ticket.subjectId).toString('base64'),
        ticket.secret,
        'the organiser can recognise the ticket'
    );

    assert.equal((await hear('checkin', ticket.subjectId, a)).status, 403);
    assert.equal((await hear('checkin', 12345)).status, 404);
    assert.equal((await hear('checkin', 2 ** 48)).status, 400);
    assert.match((await hear('checkout', ticket.subjectId)).body.message, /has not checked in yet/);
    const arrived = (await hear('checkin', ticket.subjectId)).body.data;
    assert.deepEqual([arrived.status, arrived.already], ['present', false]);
    const again = (await hear('checkin', ticket.subjectId)).body.data;
    assert.deepEqual([again.already, again.check_in_time], [true, arrived.check_in_time]);
    const left = await Promise.all([hear('checkout', ticket.subjectId), hear('checkout', ticket.subjectId)]);
    assert.deepEqual(left.map((x) => x.body.data.already).sort(), [false, true], 'two phones that hear the same person count once');

    const { roster, timeline } = await adminGet(admin, id);
    const waiting = roster.find((x) => x.attendance_status === 'waitlisted');
    assert.match((await hear('checkin', soundNumber(waiting.attendance_id))).body.message, /still on the waitlist/);
    assert.equal(timeline.filter((x) => / by sound$/.test(x.action)).length, 2);
});

test('completing an event closes attendance and issues certificates that follow corrections', async () => {
    const [admin, a, b, w] = [await createAdmin(), await createVolunteer(), await createVolunteer(), await createVolunteer()];
    const id = await createEvent(admin, { title: 'Clean <b>up</b>', max_volunteers: 2 });
    for (const v of [a, b, w]) await signUp(v, id);
    await moveEvent(id, { date: inDays(-1) });
    const attendance = (volunteer, body) =>
        request('PUT', `/api/admin/events/${id}/attendance`, { token: admin.token, body: { volunteer_id: volunteer.userId, ...body } });

    const present = await attendance(a, { status: 'present' });
    assert.equal(present.body.data.hours_logged, '3.00', 'after the event, "present" means the full schedule');
    assert.equal((await request('POST', `/api/admin/events/${id}/complete`, { token: admin.token })).status, 200);
    const roster = Object.fromEntries((await adminGet(admin, id)).roster.map((r) => [r.user_id, r.attendance_status]));
    assert.deepEqual([roster[a.userId], roster[b.userId], roster[w.userId]], ['present', 'absent', 'withdrawn']);

    const certificates = async (v) => (await request('GET', '/api/volunteer/certificates', { token: v.token })).body.data;
    const [certificate] = await certificates(a);
    assert.equal(certificate.hours_credited, '3.00');
    assert.ok(certificate.description.includes('Clean &lt;b&gt;up&lt;/b&gt;'));
    assert.equal((await certificates(b)).length, 0);
    const verify = () => request('GET', `/api/public/verify-certificate/${certificate.certificate_id}`);
    assert.equal((await verify()).body.data.event, 'Clean <b>up</b>');

    assert.equal((await attendance(a, { hours_logged: 1.5 })).body.data.hours_logged, '1.50');
    assert.equal((await verify()).body.data.hours, '1.50');
    await attendance(a, { status: 'absent' });
    assert.equal((await verify()).status, 410);
    assert.equal((await certificates(a)).length, 0);
    await attendance(a, { status: 'present' });
    assert.equal((await verify()).status, 200);
    await attendance(b, { status: 'present', hours_logged: 2 });
    assert.equal((await certificates(b))[0].hours_credited, '2.00');

    const past = async () => (await request('GET', '/api/public/events?period=past&limit=100')).body.data.some((e) => e.event_id === id);
    const completed = async () => (await request('GET', '/api/admin/dashboard-stats', { token: admin.token })).body.data.overview.total_completed_events;
    const before = await completed();
    assert.ok(await past());
    await request('POST', `/api/admin/events/${id}/archive`, { token: admin.token });
    assert.equal(await completed(), before, 'archiving keeps the event in the statistics');
    assert.ok(await past());
});

test('manual attendance: partial updates, clearing and invalid times', async () => {
    const [admin, a] = [await createAdmin(), await createVolunteer()];
    const id = await createEvent(admin);
    const attendanceId = (await signUp(a, id)).body.data.attendance_id;
    const patch = (body) => request('PATCH', `/api/admin/events/${id}/attendance/${attendanceId}`, { token: admin.token, body });
    assert.match((await patch({ status: 'present' })).body.message, /30 minutes before/);
    const day = inDays(-1);
    await moveEvent(id, { date: day });
    const times = { check_in_time: `${day}T10:00`, check_out_time: `${day}T12:00` };
    assert.equal((await patch({ status: 'present', ...times })).body.data.hours_logged, '2.00');
    const both = await patch({ ...times, hours_logged: 5, admin_remarks: 'Stayed for cleanup' });
    assert.equal(both.body.data.hours_logged, '5.00', 'hours typed by the admin win over the calculation');
    const statusOnly = await patch({ status: 'present' });
    assert.equal(statusOnly.body.data.check_in_time, both.body.data.check_in_time);
    assert.equal(statusOnly.body.data.admin_remarks, 'Stayed for cleanup');
    const cleared = await patch({ check_out_time: null });
    assert.equal(cleared.body.data.check_out_time, null);
    assert.equal(cleared.body.data.hours_logged, '0.00');
    assert.equal((await patch({ check_out_time: `${day}T09:00` })).status, 400);
    const reversed = await patch({ check_out_time: `${day}T09:00`, hours_logged: 2 });
    assert.deepEqual([reversed.status, reversed.body.message], [400, 'Check-out time must be after check-in time.']);
    assert.match((await patch({ check_in_time: `${inDays(1)}T10:00` })).body.message, /future/);
    assert.match((await patch({ check_in_time: `${inDays(-3)}T10:00` })).body.message, /within 12 hours/);
    assert.equal((await patch({ hours_logged: 1000 })).status, 400);
    assert.equal((await patch({})).status, 400);
});

test('cancelling and deleting withdraw everybody', async () => {
    const [admin, a, b] = [await createAdmin(), await createVolunteer(), await createVolunteer()];
    for (const [method, suffix] of [['POST', '/cancel'], ['DELETE', '']]) {
        const id = await createEvent(admin, { max_volunteers: 1 });
        await signUp(a, id);
        await signUp(b, id);
        assert.equal((await request(method, `/api/admin/events/${id}${suffix}`, { token: admin.token })).status, 200);
        const { rows } = await pool.query('SELECT DISTINCT status FROM attendance WHERE event_id = $1', [id]);
        assert.deepEqual(rows, [{ status: 'withdrawn' }]);
        assert.equal((await request('GET', `/api/public/events/${id}`)).status, 404);
    }
});

test('public event data has no phone number', async () => {
    const admin = await createAdmin();
    const id = await createEvent(admin, { contact_person_name: 'Meera', contact_person_phone: '9999999999' });
    const { data } = (await request('GET', `/api/public/events/${id}`)).body;
    assert.equal(data.contact_person_name, 'Meera');
    assert.ok(!('contact_person_phone' in data));
    assert.equal((await request('GET', '/api/public/events/not-a-uuid')).status, 400);
    assert.equal((await request('GET', '/api/public/latest-event')).status, 200);
});

test('regressions: delete checks out present, absent cannot re-register, manual hours override avoids false badges, pagination keeps total', async () => {
    const [admin, a, b, w] = [await createAdmin(), await createVolunteer(), await createVolunteer(), await createVolunteer()];
    const id = await createEvent(admin, { max_volunteers: 1 });
    await signUp(a, id);
    await signUp(w, id);
    await moveEvent(id, { date: inDays(0), start: '00:00', end: '23:59' });
    assert.equal((await withdraw(w, id)).status, 400, 'waitlisted cannot withdraw after start');

    const att = (v, body) => request('PUT', `/api/admin/events/${id}/attendance`, { token: admin.token, body: { volunteer_id: v.userId, ...body } });
    assert.equal((await att(a, { status: null })).status, 400);
    assert.equal((await att(a, { hours_logged: null })).status, 400);
    assert.equal((await att(a, { status: 'present', check_in_time: `${inDays(0)}T00:00` })).status, 200);
    await request('DELETE', `/api/admin/events/${id}`, { token: admin.token });
    const row = (await pool.query('SELECT check_out_time FROM attendance WHERE event_id = $1 AND volunteer_id = $2', [id, a.userId])).rows[0];
    assert.ok(row.check_out_time, 'deleting a published event checks out present volunteers');

    // Absent volunteer cannot overwrite admin mark by re-registering
    const id2 = await createEvent(admin, { max_volunteers: 2 });
    await signUp(b, id2);
    const att2 = (body) => request('PUT', `/api/admin/events/${id2}/attendance`, { token: admin.token, body: { volunteer_id: b.userId, ...body } });
    await att2({ status: 'absent', admin_remarks: 'No show' });
    assert.equal((await signUp(b, id2)).status, 400);

    // Explicit lower hours_logged with times must NOT fire badge award using full duration hours
    const id3 = await createEvent(admin, { category: 'Wall Painting', max_volunteers: 2 });
    await signUp(b, id3);
    await moveEvent(id3, { date: inDays(-1) });
    const override = await request('PUT', `/api/admin/events/${id3}/attendance`, {
        token: admin.token,
        body: { volunteer_id: b.userId, status: 'present', check_in_time: `${inDays(-1)}T08:00`, check_out_time: `${inDays(-1)}T19:00`, hours_logged: 2 },
    });
    assert.equal(override.body.data.hours_logged, '2.00');
    const badges = (await request('GET', '/api/volunteer/dashboard', { token: b.token })).body.data.impact.earned_badges;
    assert.ok(!badges.some((x) => x.name === 'Mural Maestro'), 'should not award 10h badge when overridden to 2h');

    // Out-of-range page still returns accurate totalRecords
    const beyond = (await request('GET', '/api/admin/events?limit=1&offset=999', { token: admin.token })).body;
    assert.equal(beyond.data.length, 0);
    assert.ok(beyond.pagination.totalRecords >= 2);

    // Leaving present clears stale timestamps and resets hours to 0
    const leftPresent = await request('PUT', `/api/admin/events/${id3}/attendance`, {
        token: admin.token,
        body: { volunteer_id: b.userId, status: 'absent' },
    });
    assert.equal(leftPresent.body.data.hours_logged, '0.00');
    assert.equal(leftPresent.body.data.check_in_time, null);
    assert.equal(leftPresent.body.data.check_out_time, null);

    // Editing a started event with unchanged HH:MM start_time succeeds, and deleting an overdue event caps checkout at ends_at
    const id4 = await createEvent(admin, { max_volunteers: 2 });
    await signUp(a, id4);
    await moveEvent(id4, { date: inDays(-2), start: '10:00', end: '12:00' });
    assert.equal(
        (await request('PUT', `/api/admin/events/${id4}`, { token: admin.token, body: { start_time: '10:00', description: 'Updated' } })).status,
        200
    );
    assert.equal(
        (await request('PUT', `/api/admin/events/${id4}/attendance`, { token: admin.token, body: { volunteer_id: a.userId, status: 'present', check_in_time: `${inDays(-2)}T10:00` } })).status,
        200
    );
    await request('DELETE', `/api/admin/events/${id4}`, { token: admin.token });
    const capped = (await pool.query('SELECT hours_logged FROM attendance WHERE event_id = $1 AND volunteer_id = $2', [id4, a.userId])).rows[0];
    assert.equal(capped.hours_logged, '2.00', 'overdue delete caps checkout at event end time');

    // Upcoming published events appear before past/non-upcoming events in volunteer list
    const upcomingId = await createEvent(admin, { title: 'Future Drive' });
    const volEvents = (await request('GET', '/api/volunteer/events', { token: a.token })).body.data;
    const upcomingIdx = volEvents.findIndex((e) => e.event_id === upcomingId);
    const firstClosedIdx = volEvents.findIndex((e) => e.status !== 'published');
    assert.ok(upcomingIdx >= 0);
    assert.ok(firstClosedIdx === -1 || upcomingIdx < firstClosedIdx);
});
