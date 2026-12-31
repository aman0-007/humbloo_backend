const { Router } = require('express');
const { validate } = require('../middlewares/validate');
const { authenticate, assertOwnPage } = require('../middlewares/authenticate');
const { readSessionCookie } = require('../common/cookies');
const limits = require('../middlewares/rateLimit');
const auth = require('../modules/auth/auth.controller');
const schema = require('../modules/auth/auth.schema');

const router = Router();

const guardCookieLogout = (req, _res, next) => {
    if (!/^Bearer\b/i.test((req.headers.authorization || '').trim()) && readSessionCookie(req)) assertOwnPage(req);
    next();
};

router.post('/register', limits.registerLimiter, validate({ body: schema.register }), auth.register);
router.post('/login', validate({ body: schema.login }), limits.loginIpLimiter, limits.loginLimiter, auth.login);
router.post('/forgot-password', validate({ body: schema.forgotPassword }), limits.passwordResetIpLimiter, limits.passwordResetLimiter, auth.forgotPassword);
router.post(
    '/reset-password/:userId/:token',
    validate({ params: schema.resetParams, body: schema.resetPassword }),
    limits.passwordResetIpLimiter,
    limits.resetPasswordUserLimiter,
    auth.resetPassword
);

router.post('/logout', guardCookieLogout, auth.logout);
router.post('/verify-email', limits.verifyEmailLimiter, validate({ body: schema.verifyEmail }), auth.verifyEmail);
router.post('/resend-verification', authenticate, limits.resendVerificationLimiter, auth.resendVerification);

router.get('/me', authenticate, auth.me);
router.put('/change-password', authenticate, validate({ body: schema.changePassword }), auth.changePassword);

module.exports = router;
