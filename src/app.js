const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const swaggerUi = require('swagger-ui-express');

const { env } = require('./config/env');
const { pool } = require('./config/database');
const { loadOpenApi } = require('./config/openapi');
const { notFoundHandler, errorHandler } = require('./middlewares/errorHandler');

const GALLERY_UPLOAD = /^\/api\/admin\/gallery\/?$/i;
const READY_TIMEOUT_MS = 3_000;

const app = express();
app.set('trust proxy', env.trustProxy);

// API responses are JSON; Swagger UI needs inline scripts, so CSP is relaxed only on those routes.
app.use(helmet());
app.use(cors({ origin: env.corsOrigins, credentials: true, maxAge: 600 }));

if (env.nodeEnv !== 'test') {
    // Reset links carry a one-time token in the path: keep it out of the logs regardless of case or encoding.
    morgan.token('safe-url', (req) => req.originalUrl.replace(/(\/+reset-password(?:\/|%2f))[^?#]*/i, '$1[redacted]'));
    app.use(morgan(':remote-addr :method :safe-url :status :response-time ms'));
}

const parseJson = express.json({ limit: '100kb' });
app.use((req, res, next) => (GALLERY_UPLOAD.test(req.path) ? next() : parseJson(req, res, next)));

// Health: "health" = the process runs, "ready" = it can also reach the database.
app.get(['/api/health', '/health'], (_req, res) => res.json({ status: 'UP', timestamp: new Date() }));
app.get(['/api/ready', '/ready'], async (_req, res) => {
    let timer;
    try {
        await Promise.race([
            pool.query('SELECT 1'),
            new Promise((_resolve, reject) => {
                timer = setTimeout(() => reject(Object.assign(new Error('Readiness timeout'), { code: 'ETIMEDOUT' })), READY_TIMEOUT_MS);
                timer.unref();
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
    res.json({ status: 'READY', timestamp: new Date() });
});

const openApi = loadOpenApi();
app.get('/api/openapi.json', (_req, res) => res.json(openApi));
app.use(['/api/api-docs', '/api-docs'], helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(openApi, { explorer: true }));
app.get(['/', '/api'], (_req, res) => res.redirect('/api/api-docs'));

app.use('/api/public', require('./routes/public.routes'));
app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/volunteer', require('./routes/volunteer.routes'));
app.use('/api/admin', require('./routes/admin.routes'));

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
