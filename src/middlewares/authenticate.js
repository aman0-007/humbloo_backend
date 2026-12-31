const { pool } = require('../config/database');
const { unauthorized, forbidden } = require('../common/errors');
const { verifySessionToken } = require('../modules/auth/tokens');
const { readSessionCookie } = require('../common/cookies');
const { env } = require('../config/env');
const authRepository = require('../modules/auth/auth.repository');

/** Browsers attach cookies by themselves, so changes must come from our own pages. */
function assertOwnPage(req) {
    if (['GET', 'HEAD'].includes(req.method)) return;
    const origin = req.headers.origin || '';
    if (env.corsOrigins.includes(origin)) return;
    if (URL.canParse(origin)) {
        const parsed = new URL(origin);
        if (parsed.protocol === `${req.protocol}:` && parsed.host === req.headers.host) return;
    }
    throw forbidden('This request did not come from the SevaLog website.', 'ORIGIN_REJECTED');
}

function readToken(req) {
    const authHeader = (req.headers.authorization || '').trim();
    if (/^Bearer\b/i.test(authHeader)) {
        const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
        if (!match) throw unauthorized('Access denied. No valid token provided.', 'TOKEN_MISSING');
        return match[1];
    }
    const cookie = readSessionCookie(req);
    if (!cookie) throw unauthorized('Access denied. No valid token provided.', 'TOKEN_MISSING');
    assertOwnPage(req);
    return cookie;
}

/**
 * Checks the token AND the account behind it, so deactivated users and tokens
 * issued before a password change are rejected immediately.
 */
async function authenticate(req, _res, next) {
    const claims = verifySessionToken(readToken(req));
    const user = await authRepository.findSession(pool, claims.userId);
    if (!user || !user.is_active || user.token_version !== claims.tokenVersion) {
        throw unauthorized('Session expired. Please log in again.', 'TOKEN_REVOKED');
    }
    req.user = {
        userId: user.user_id,
        role: user.role,
        isFullAdmin: user.role === 'admin' && user.admin_level === 'full',
        emailVerified: Boolean(user.email_verified_at),
    };
    next();
}

const requireRole = (role) => (req, _res, next) =>
    next(req.user?.role === role ? undefined : forbidden(`Access denied. ${role === 'admin' ? 'Admin' : 'Volunteer'} privileges required.`));

const requireFullAdmin = (req, _res, next) =>
    next(req.user?.isFullAdmin ? undefined : forbidden('Only a full admin can do this.', 'FULL_ADMIN_REQUIRED'));

const requireVerifiedEmail = (req, _res, next) =>
    next(req.user?.emailVerified ? undefined : forbidden('Please confirm your email address first. You can request a new link on your dashboard.', 'EMAIL_NOT_VERIFIED'));

module.exports = { authenticate, assertOwnPage, requireRole, requireFullAdmin, requireVerifiedEmail };
