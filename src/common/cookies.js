/** The session cookie of the website. Scripts cannot read it (HttpOnly). */
const { env } = require('../config/env');

const NAME = 'sevalog_session';
const options = { httpOnly: true, secure: env.cookie.secure, sameSite: env.cookie.sameSite, path: '/' };

const setSessionCookie = (res, token, expiresAt) => res.cookie(NAME, token, { ...options, expires: expiresAt });
const clearSessionCookie = (res) => res.clearCookie(NAME, options);

function readSessionCookie(req) {
    for (const part of (req.headers.cookie || '').split(';')) {
        const trimmed = part.trim();
        const eq = trimmed.indexOf('=');
        if (eq === -1) continue;
        const name = trimmed.slice(0, eq);
        if (name !== NAME) continue;
        const raw = trimmed.slice(eq + 1);
        if (!raw) return null;
        try {
            return decodeURIComponent(raw);
        } catch {
            return raw;
        }
    }
    return null;
}

module.exports = { setSessionCookie, clearSessionCookie, readSessionCookie };
