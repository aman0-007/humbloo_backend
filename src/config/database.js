const { Pool, types } = require('pg');
const { env } = require('./env');

// Return DATE columns as 'YYYY-MM-DD' strings. A JS Date would shift the day
// whenever the server runs in a timezone other than UTC.
const PG_DATE_OID = 1082;
types.setTypeParser(PG_DATE_OID, (value) => value);

const pool = new Pool({
    ...env.db,
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 30_000,
});
pool.on('error', (err) => console.error('[database] idle client error:', err.message));

/** Run `work(client)` in a transaction: commit on success, roll back on any error. */
async function withTransaction(work) {
    const client = await pool.connect();
    let broken = false;
    try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {
            broken = true;
        });
        throw error;
    } finally {
        client.release(broken);
    }
}

module.exports = { pool, withTransaction };
