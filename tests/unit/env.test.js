const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { loadEnv } = require('../../src/config/env');

const valid = { DATABASE_URL: 'postgres://x/y', JWT_SECRET: 'a'.repeat(32), FRONTEND_URL: 'https://app.example.org/' };

test('accepts a minimal configuration and fills in defaults', () => {
    const env = loadEnv({ ...valid, NODE_ENV: 'production', PORT: '' });
    assert.equal(env.port, 5000);
    assert.equal(env.frontendUrl, 'https://app.example.org');
    assert.deepEqual(env.corsOrigins, ['https://app.example.org']);
});

test('rejects missing, short and publicly known JWT secrets', () => {
    for (const secret of [undefined, '', 'short', 'your_jwt_secret']) {
        assert.throws(() => loadEnv({ ...valid, JWT_SECRET: secret }), /JWT_SECRET/);
    }
});

test('requires FRONTEND_URL with https in production and a database everywhere', () => {
    assert.throws(() => loadEnv({ ...valid, NODE_ENV: 'production', FRONTEND_URL: '' }), /FRONTEND_URL/);
    assert.throws(() => loadEnv({ ...valid, NODE_ENV: 'production', FRONTEND_URL: 'http://app.example.org' }), /https/);
    assert.throws(() => loadEnv({ ...valid, DATABASE_URL: '' }), /DATABASE_URL/);
});

test('parses TRUST_PROXY booleans/numbers and validates extra settings', () => {
    assert.equal(loadEnv({ ...valid, TRUST_PROXY: 'true' }).trustProxy, true);
    assert.equal(loadEnv({ ...valid, TRUST_PROXY: 'false' }).trustProxy, false);
    assert.equal(loadEnv({ ...valid, TRUST_PROXY: '2' }).trustProxy, 2);
    assert.equal(loadEnv({ ...valid, PORT: '   ' }).port, 5000);
    assert.throws(() => loadEnv({ ...valid, CORS_ORIGINS: '*' }), /CORS_ORIGINS/);
    assert.throws(() => loadEnv({ ...valid, JWT_EXPIRES_IN: '1dayz' }), /JWT_EXPIRES_IN/);
    assert.throws(() => loadEnv({ ...valid, EMAIL_PORT: '99999' }), /EMAIL_PORT/);
    assert.throws(() => loadEnv({ ...valid, DB_PORT: '0' }), /DB_PORT/);
    assert.throws(() => loadEnv({ ...valid, RATE_LIMIT_WINDOW_MINUTES: '99999' }), /RATE_LIMIT_WINDOW_MINUTES/);
    assert.equal(Object.isFrozen(loadEnv(valid).jwt), true);
});
