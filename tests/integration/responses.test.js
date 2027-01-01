/** Answers with every optional field filled in. tests/helpers/contract.js compares them with docs/openapi. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { useApi, request, createVolunteer, createAdmin, createEvent, moveEvent, signUp, inDays } = require('../helpers/api');

useApi();

const ok = async (...args) => {
    const res = await request(...args);
    assert.ok(res.status < 300, `${args[0]} ${args[1]}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
};

test('profile, event, certificate and volunteer details with all fields', async () => {
    const [admin, volunteer] = [await createAdmin(), await createVolunteer({ phoneNumber: '9811112222' })];
    await ok('PUT', '/api/volunteer/profile', {
        token: volunteer.token,
        body: {
            dateOfBirth: '2000-01-31', gender: 'Female', bloodGroup: 'O+', residentialAddress: 'Chembur', city: 'Mumbai', state: 'Maharashtra',
            pincode: '400071', emergencyContactName: 'Ravi', emergencyContactRelation: 'Brother', emergencyContactNumber: '9811113333',
            medicalConditions: 'None', educationLevel: 'Graduate', collegeName: 'Test College', profession: 'Teacher',
            skills: ['Painting'], languagesSpoken: ['Hindi'], interestedActivities: ['Teaching'],
        },
    });
    await ok('GET', '/api/volunteer/profile', { token: volunteer.token });

    const id = await createEvent(admin, {
        description: 'Bring gloves', category: 'Wall Painting', max_volunteers: 5, min_volunteers: 1, registration_deadline: `${inDays(2)}T10:00`,
        google_maps_link: 'https://maps.google.com/?q=19,72', contact_person_name: 'Meera', contact_person_phone: '9811114444',
    });
    await signUp(volunteer, id);
    for (const path of [`/api/public/events/${id}`, '/api/public/events', '/api/public/latest-event']) await ok('GET', path);
    await ok('GET', '/api/volunteer/dashboard', { token: volunteer.token });
    await ok('GET', '/api/admin/dashboard-stats', { token: admin.token });
    await ok('GET', '/api/admin/events', { token: admin.token });

    await moveEvent(id, { date: inDays(-1) });
    await ok('PUT', `/api/admin/events/${id}/attendance`, { token: admin.token, body: { volunteer_id: volunteer.userId, status: 'present', admin_remarks: 'Thanks' } });
    await ok('POST', `/api/admin/events/${id}/complete`, { token: admin.token });
    for (const path of ['events', 'dashboard', 'leaderboard', 'feed']) await ok('GET', `/api/volunteer/${path}`, { token: volunteer.token });
    await ok('GET', `/api/admin/events/${id}`, { token: admin.token });
    await ok('GET', `/api/admin/volunteers/${volunteer.userId}`, { token: admin.token });
    await ok('GET', '/api/admin/dashboard-stats', { token: admin.token });
    await ok('GET', '/api/public/impact-stats');

    const [certificate] = await ok('GET', '/api/volunteer/certificates', { token: volunteer.token });
    const mine = await ok('GET', `/api/volunteer/certificates/${certificate.certificate_id}/download`, { token: volunteer.token });
    const open = await ok('GET', `/api/public/verify-certificate/${certificate.certificate_id}/download`);
    assert.equal(open.hours_credited, '3.00');
    assert.equal(mine.hours_credited, open.hours_credited);
    const stranger = await createVolunteer();
    const path = `/api/volunteer/certificates/${certificate.certificate_id}/download`;
    assert.equal((await request('GET', path, { token: stranger.token })).status, 404, 'certificates of others stay private');
});

test('an admin edits a task, and an assigned admin reports progress', async () => {
    const [admin, helper, volunteer] = [await createAdmin(), await createAdmin(), await createVolunteer()];
    const eventId = await createEvent(admin);
    const create = (body) => ok('POST', '/api/admin/tasks', { token: admin.token, body: { title: 'Poster', ...body } });
    const task = await create({
        assigned_to: helper.userId, description: 'A4', deadline: `${inDays(2)}T10:00`, event_id: eventId, hours_awarded: 2, is_public: true,
    });
    const path = `/api/admin/tasks/${task.task_id}`;
    const put = (token) => request('PUT', path, { token, body: { title: 'Big poster' } });
    assert.equal((await put(helper.token)).status, 403, 'only the creator edits');
    assert.equal((await put(admin.token)).body.data.title, 'Big poster');

    await ok('PATCH', `${path}/progress`, { token: helper.token, body: { status: 'pending_verification', volunteer_remarks: 'Done' } });
    const details = await ok('GET', path, { token: admin.token });
    assert.deepEqual([details.status, details.can_manage, details.timeline.length], ['pending_verification', true, 3]);
    await ok('PATCH', `${path}/status`, { token: admin.token, body: { status: 'completed', admin_remarks: 'Great' } });
    await ok('GET', '/api/admin/tasks', { token: admin.token });
    await ok('GET', `/api/volunteer/tasks/${task.task_id}`, { token: volunteer.token });

    const own = await create({ assigned_to: volunteer.userId, description: 'A5', deadline: `${inDays(2)}T10:00`, event_id: eventId, hours_awarded: 1 });
    await ok('PATCH', `/api/volunteer/tasks/${own.task_id}/progress`, { token: volunteer.token, body: { status: 'in_progress', volunteer_remarks: 'Started' } });
    await ok('GET', '/api/volunteer/tasks', { token: volunteer.token });
});
