const { test } = require('node:test');
const assert = require('node:assert/strict');
const { useApi, request, pool, createVolunteer, createAdmin, createEvent, moveEvent, signUp, inDays } = require('../helpers/api');

useApi();

const statistics = async (token) => {
    const res = await request('GET', '/api/admin/statistics', { token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data;
};
const named = (rows, name) => rows.find((r) => r.name === name);

test('an empty database gives zeros, not errors', async () => {
    const admin = await createAdmin({ level: 'coordinator' });
    const data = await statistics(admin.token);
    assert.equal(data.people.volunteers, 0);
    assert.equal(data.hours.average_per_volunteer, 0);
    assert.equal(data.outings.attendance_percent, 0);
    assert.equal(data.months.length, 12);
    assert.deepEqual(data.genders.map((g) => [g.name, g.volunteers]), [['Female', 0], ['Male', 0], ['Other', 0], ['Not given', 0]]);
});

test('groups, averages and months add up', async () => {
    const admin = await createAdmin();
    const [asha, ravi, zoya, gone] = [
        await createVolunteer({ gender: 'Female', city: 'Mumbai', collegeName: 'VES College', interestedActivities: ['Education'] }),
        await createVolunteer({ gender: 'male', city: 'mumbai ', collegeName: 'ves college' }),
        await createVolunteer({ gender: undefined, city: 'Thane' }),
        await createVolunteer({ gender: 'Female' }),
    ];
    await pool.query(`UPDATE users SET date_of_birth = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date - INTERVAL '18 years' WHERE user_id = $1`, [asha.userId]);

    // Three hours for two people, and one who did not come
    const id = await createEvent(admin, { category: 'Wall Painting', volunteers_needed: 4 });
    for (const volunteer of [asha, ravi, zoya]) await signUp(volunteer, id);
    await moveEvent(id, { date: inDays(-1) });
    for (const volunteer of [asha, ravi]) {
        await request('PUT', `/api/admin/events/${id}/attendance`, { token: admin.token, body: { volunteer_id: volunteer.userId, status: 'present' } });
    }
    await request('POST', `/api/admin/events/${id}/complete`, { token: admin.token });
    await createEvent(admin, {}, { publish: false });

    // One task with six hours, and one that is late
    const task = await request('POST', '/api/admin/tasks', { token: admin.token, body: { title: 'Poster', assigned_to: asha.userId, hours_awarded: 6 } });
    const done = await request('PATCH', `/api/admin/tasks/${task.body.data.task_id}/status`, { token: admin.token, body: { status: 'completed' } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const late = await request('POST', '/api/admin/tasks', { token: admin.token, body: { title: 'Late', assigned_to: ravi.userId } });
    await pool.query(`UPDATE tasks SET deadline = CURRENT_TIMESTAMP - INTERVAL '1 day' WHERE task_id = $1`, [late.body.data.task_id]);
    assert.equal((await request('DELETE', `/api/admin/volunteers/${gone.userId}`, { token: admin.token })).status, 200);

    const data = await statistics(admin.token);
    assert.deepEqual(
        [data.people.volunteers, data.people.active_volunteers, data.people.returning_volunteers, data.people.deactivated, data.people.active_percent],
        [3, 2, 1, 1, 67]
    );
    assert.deepEqual(data.hours, {
        total: 12, average_per_volunteer: 4, average_per_active_volunteer: 6, median_per_active_volunteer: 6, average_per_activity: 4,
    });
    assert.deepEqual(data.genders.map((g) => [g.name, g.volunteers, g.hours]), [['Female', 1, 9], ['Male', 1, 3], ['Other', 0, 0], ['Not given', 1, 0]]);
    assert.equal(named(data.age_groups, '18 to 20').volunteers, 1, 'the birthday itself counts');
    assert.equal(named(data.age_groups, 'Not given').volunteers, 2);
    for (const groups of [data.genders, data.age_groups]) assert.equal(groups.reduce((sum, g) => sum + g.volunteers, 0), 3);
    assert.deepEqual([data.cities[0].volunteers, data.colleges[0].volunteers], [2, 2], 'capitals and spaces make no difference');
    assert.deepEqual(data.interests, [{ name: 'Education', volunteers: 1 }]);

    assert.equal(data.months.reduce((sum, m) => sum + m.hours, 0), data.hours.total);
    assert.equal(data.months.at(-1).new_volunteers, 4);
    assert.equal(data.months.at(-1).month, inDays(0).slice(0, 7));
    assert.deepEqual(
        [data.outings.completed, data.outings.drafts, data.outings.present, data.outings.absent, data.outings.attendance_percent, data.outings.filled_percent],
        [1, 1, 2, 1, 67, 50]
    );
    assert.deepEqual([data.tasks.total, data.tasks.completed, data.tasks.open, data.tasks.late, data.tasks.completed_percent], [2, 1, 1, 1, 50]);
    assert.equal(named(data.ranks, 'New Friend').volunteers, 3);
    assert.equal(named(data.badges, 'The First Brick').volunteers, 2);
    assert.deepEqual(data.top_volunteers.map((v) => v.hours), [9, 3]);
    assert.deepEqual(data.top_outings.map((o) => [o.event_id, o.volunteers, o.hours]), [[id, 2, 6]]);
});

test('only organisers see the statistics', async () => {
    const volunteer = await createVolunteer();
    assert.equal((await request('GET', '/api/admin/statistics', { token: volunteer.token })).status, 403);
    assert.equal((await request('GET', '/api/admin/statistics')).status, 401);
});
