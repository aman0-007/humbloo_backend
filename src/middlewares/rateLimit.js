const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { env } = require('../config/env');

const build = (options) =>
    rateLimit({
        windowMs: env.rateLimit.windowMs,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        handler: (_req, res) =>
            res.status(429).json({ success: false, code: 'RATE_LIMITED', message: 'Too many attempts. Please wait a few minutes and try again.' }),
        ...options,
    });

const accountKey = (req) => (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 255) : '');

/** Failed logins per account and address, so one shared Wi-Fi does not lock everybody out. */
const loginLimiter = build({
    limit: env.rateLimit.loginMaxFailures,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${accountKey(req)}`,
});

/** Failed logins per address across all accounts (password spraying). */
const loginIpLimiter = build({ limit: env.rateLimit.loginMaxFailures * 10, skipSuccessfulRequests: true });

const registerLimiter = build({ limit: 30 });
const passwordResetLimiter = build({ limit: 5, keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${accountKey(req)}` });
const passwordResetIpLimiter = build({ limit: 30 });
const resetPasswordUserLimiter = build({ limit: 10, keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${req.valid?.params?.userId || ''}` });

const verifyEmailLimiter = build({ limit: 60 });
const resendVerificationLimiter = build({ limit: 3, keyGenerator: (req) => req.user.userId });
const publicLimiter = build({ windowMs: 60_000, limit: 120 });

module.exports = {
    loginLimiter, loginIpLimiter, registerLimiter, passwordResetLimiter, passwordResetIpLimiter, resetPasswordUserLimiter,
    verifyEmailLimiter, resendVerificationLimiter, publicLimiter,
};
