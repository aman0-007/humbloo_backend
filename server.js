const { env } = require('./src/config/env');
const { pool } = require('./src/config/database');
const mailer = require('./src/common/mailer');
const app = require('./src/app');

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function start() {
    // Without a database the API cannot do anything useful, so do not start.
    await pool.query('SELECT 1');
    const server = app.listen(env.port, '0.0.0.0', () => console.log(`[server] listening on port ${env.port} (${env.nodeEnv})`));
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;
    server.on('error', async (err) => {
        console.error('[server] server error:', err.message);
        mailer.close();
        await pool.end().catch(() => {});
        process.exit(1);
    });

    let shuttingDown = false;
    const shutdown = (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`[server] ${signal} received, shutting down`);
        setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
        server.closeIdleConnections?.();
        server.close(async (err) => {
            mailer.close();
            await pool.end().catch((poolErr) => console.error('[database] shutdown error:', poolErr.message));
            process.exit(err ? 1 : 0);
        });
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
}

start().catch((err) => {
    console.error('[server] could not start:', err.message);
    process.exit(1);
});
