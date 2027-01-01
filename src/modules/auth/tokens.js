/** Every JWT the API issues or accepts goes through this file. */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { env } = require('../../config/env');
const { unauthorized, badRequest } = require('../../common/errors');

const ALGORITHM = 'HS256';
const RESET_TOKEN_TTL = '15m';
const VERIFY_EMAIL_TTL = '3d';
const QR_TOKEN_TTL = '30s';

const deriveKey = (purpose) => crypto.createHmac('sha256', env.jwt.secret).update(`sevalog:${purpose}`).digest();
const SESSION_KEY = deriveKey('session');
const EMAIL_KEY = deriveKey('verify-email');
const QR_KEY = deriveKey('qr');

const sign = (payload, secret, expiresIn) => jwt.sign(payload, secret, { algorithm: ALGORITHM, expiresIn });
const verify = (token, secret) => jwt.verify(token, secret, { algorithms: [ALGORITHM] });

const signSessionToken = (user) =>
    sign({ userId: user.user_id, tokenVersion: user.token_version }, SESSION_KEY, env.jwt.expiresIn);

const sessionExpiry = (token) => new Date(jwt.decode(token).exp * 1000);

function verifySessionToken(token) {
    let claims;
    try {
        claims = verify(token, SESSION_KEY);
    } catch (err) {
        if (err.name === 'TokenExpiredError') throw unauthorized('Session expired. Please log in again.', 'TOKEN_EXPIRED');
        throw unauthorized('Invalid token. Please log in again.', 'TOKEN_INVALID');
    }
    if (typeof claims.userId !== 'string' || !claims.userId) throw unauthorized('Invalid token. Please log in again.', 'TOKEN_INVALID');
    // Tokens issued before token versions existed count as version 0.
    return { userId: claims.userId, tokenVersion: claims.tokenVersion ?? 0 };
}

// The current password hash is part of the key, so a reset link stops working
// as soon as the password changes.
const resetSecret = (passwordHash) => crypto.createHmac('sha256', deriveKey('reset')).update(passwordHash).digest();
const signResetToken = (user) => sign({ userId: user.user_id, purpose: 'reset' }, resetSecret(user.password_hash), RESET_TOKEN_TTL);

function isValidResetToken(token, user) {
    try {
        const claims = verify(token, resetSecret(user.password_hash));
        return claims.purpose === 'reset' && claims.userId === user.user_id;
    } catch {
        return false;
    }
}

// The address is part of the token: a link for an old address cannot confirm a new one.
const signEmailToken = (user) => sign({ sub: user.user_id, email: user.email, purpose: 'verify-email' }, EMAIL_KEY, VERIFY_EMAIL_TTL);

function readEmailToken(token) {
    try {
        const { sub, email, purpose } = verify(token, EMAIL_KEY);
        return purpose === 'verify-email' && typeof sub === 'string' && typeof email === 'string' ? { userId: sub, email } : null;
    } catch {
        return null;
    }
}

const signQrToken = (eventId, action) => sign({ eventId, action }, QR_KEY, QR_TOKEN_TTL);

/** Returns the event ID. Errors are 400, not 401: the user's own session is fine. */
function verifyQrToken(token, action) {
    let claims;
    try {
        claims = verify(token, QR_KEY);
    } catch (err) {
        const expired = err.name === 'TokenExpiredError';
        throw badRequest(expired ? 'QR code has expired.' : 'Invalid QR code.', expired ? 'QR_EXPIRED' : 'QR_INVALID');
    }
    if (!claims.eventId || claims.action !== action) throw badRequest(`This is not a ${action} QR code.`, 'QR_WRONG_TYPE');
    return claims.eventId;
}

module.exports = {
    deriveKey, signSessionToken, sessionExpiry, verifySessionToken, signResetToken, isValidResetToken,
    signEmailToken, readEmailToken, signQrToken, verifyQrToken,
};
