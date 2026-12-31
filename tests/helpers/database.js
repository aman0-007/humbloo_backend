const { Client } = require('pg');
const { env } = require('../../src/config/env');

/** Create this file's test database when it does not exist yet. */
async function ensureDatabase() {
    const name = env.db.connectionString ? new URL(env.db.connectionString).pathname.slice(1) : env.db.database;
    if (!/test/.test(name || '')) throw new Error(`Refusing to use "${name}": the test database name must contain "test".`);
    const adminConfig = env.db.connectionString
        ? (() => {
              const url = new URL(env.db.connectionString);
              url.pathname = '/postgres';
              return { connectionString: url.toString() };
          })()
        : { ...env.db, database: 'postgres' };
    const admin = new Client(adminConfig);
    await admin.connect();
    try {
        const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
        if (!exists.rowCount) await admin.query(`CREATE DATABASE "${name.replace(/"/g, '""')}" TEMPLATE template0`);
    } finally {
        await admin.end();
    }
}

module.exports = { ensureDatabase };
