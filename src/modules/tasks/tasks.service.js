const { pool, withTransaction } = require('../../config/database');
const { badRequest, forbidden, notFound } = require('../../common/errors');
const { splitCount } = require('../../common/http');
const repository = require('./tasks.repository');

const CLOSED = ['completed', 'cancelled'];

async function lockTask(client, taskId) {
    const task = await repository.lock(client, taskId);
    if (!task) throw notFound('Task not found.');
    return task;
}

/** Only the creator manages a task, unless that admin is gone; then any admin can. */
const canManage = (task, adminId) => task.created_by === adminId || !task.creator_is_active;

function assertCanManage(task, adminId) {
    if (!canManage(task, adminId)) throw forbidden('Access Denied: Only the creator of this task can modify or verify it.');
}

async function assertAssignable(client, userId) {
    if (!(await repository.isActiveUser(client, userId))) throw badRequest('The selected assignee does not exist or is deactivated.');
}

async function assertActiveEvent(client, eventId) {
    if (eventId && !(await repository.isActiveEvent(client, eventId))) {
        throw badRequest('The selected event does not exist or was deleted.');
    }
}

function assertFutureDeadline(deadline) {
    if (deadline && deadline < new Date()) throw badRequest('Deadline cannot be in the past.');
}

const create = (input, adminId) => {
    assertFutureDeadline(input.deadline);
    return withTransaction(async (client) => {
        await assertAssignable(client, input.assigned_to);
        await assertActiveEvent(client, input.event_id);
        const task = await repository.insert(client, { ...input, created_by: adminId });
        await repository.log(client, task.task_id, adminId, 'Task created and assigned');
        return task;
    });
};

const update = (taskId, changes, adminId) =>
    withTransaction(async (client) => {
        const task = await lockTask(client, taskId);
        assertCanManage(task, adminId);
        if (CLOSED.includes(task.status)) throw badRequest('Cannot edit completed or cancelled tasks.');

        if (changes.deadline && changes.deadline.getTime() !== task.deadline?.getTime()) assertFutureDeadline(changes.deadline);
        if (changes.assigned_to && changes.assigned_to !== task.assigned_to) {
            if (task.status !== 'assigned') throw badRequest('Cannot reassign a task once work has started.');
            await assertAssignable(client, changes.assigned_to);
        }
        if (changes.event_id !== undefined && changes.event_id !== task.event_id) {
            await assertActiveEvent(client, changes.event_id);
        }

        const fields = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
        if (!Object.keys(fields).length) throw badRequest('No valid fields provided for update.');
        const updated = await repository.update(client, taskId, fields);
        await repository.log(client, taskId, adminId, 'Task details updated');
        return updated;
    });

/** Hours only change on completion; when none are given the estimate stays. */
const changeStatus = (taskId, { status, admin_remarks, hours_awarded }, adminId) =>
    withTransaction(async (client) => {
        const task = await lockTask(client, taskId);
        assertCanManage(task, adminId);
        if (CLOSED.includes(task.status)) throw badRequest('This task is already closed.', 'TASK_CLOSED');

        const completing = status === 'completed';
        const updated = await repository.update(client, taskId, {
            status, admin_remarks, hours_awarded: completing ? hours_awarded : undefined,
        });
        await repository.log(
            client, taskId, adminId,
            completing ? `Task verified and completed. Awarded ${Number(updated.hours_awarded)} hours.` : `Task status changed to ${status}`
        );
        return updated;
    });

const remove = (taskId, adminId) =>
    withTransaction(async (client) => {
        const task = await lockTask(client, taskId);
        assertCanManage(task, adminId);
        await repository.update(client, taskId, {
            is_deleted: true, deleted_at: new Date(), deleted_by: adminId,
            status: CLOSED.includes(task.status) ? undefined : 'cancelled',
        });
        await repository.log(client, taskId, adminId, 'Task deleted');
    });

/** The assignee (volunteer or admin) reports progress. */
const updateProgress = (taskId, { status, volunteer_remarks }, userId) =>
    withTransaction(async (client) => {
        const task = await lockTask(client, taskId);
        if (task.assigned_to !== userId) throw forbidden('You can only update tasks assigned to you.');
        if (CLOSED.includes(task.status)) throw badRequest('This task is already closed.', 'TASK_CLOSED');
        const updated = await repository.update(client, taskId, { status, volunteer_remarks });
        await repository.log(client, taskId, userId, `Assignee updated status to ${status}`);
        return updated;
    });

async function list(filters) {
    const raw = await repository.list(pool, filters);
    const fallbackTotal = !raw.length && filters.offset > 0 ? await repository.count(pool, filters) : 0;
    return splitCount(raw, fallbackTotal);
}

const listAssignableAdmins = () => repository.listActiveAdmins(pool);

async function getForAdmin(taskId, adminId) {
    const task = await repository.findById(pool, taskId);
    if (!task) throw notFound('Task not found.');
    return { ...task, can_manage: canManage(task, adminId), timeline: await repository.timeline(pool, taskId) };
}

/** Review remarks are private to the assignee, even on public tasks. */
const hidePrivateRemarks = (task, userId) =>
    task.assigned_to === userId ? task : { ...task, volunteer_remarks: null, admin_remarks: null };

async function listForVolunteer(userId, page) {
    const raw = await repository.listVisibleTo(pool, userId, page);
    const fallbackTotal = !raw.length && page.offset > 0 ? await repository.countVisibleTo(pool, userId) : 0;
    const { rows, total } = splitCount(raw, fallbackTotal);
    return { rows: rows.map((task) => hidePrivateRemarks(task, userId)), total };
}

async function getForVolunteer(taskId, userId) {
    const task = await repository.findById(pool, taskId);
    if (!task || (task.assigned_to !== userId && !task.is_public)) throw notFound('Task not found or access denied.');
    return { ...hidePrivateRemarks(task, userId), timeline: await repository.timeline(pool, taskId) };
}

module.exports = {
    create, update, changeStatus, remove, updateProgress, list, listAssignableAdmins, getForAdmin, listForVolunteer, getForVolunteer,
};
