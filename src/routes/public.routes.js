const { Router } = require('express');
const { validate } = require('../middlewares/validate');
const { publicLimiter } = require('../middlewares/rateLimit');
const { idParams } = require('../common/schemas');
const events = require('../modules/events/events.controller');
const eventsSchema = require('../modules/events/events.schema');
const certificates = require('../modules/certificates/certificates.controller');
const stats = require('../modules/stats/stats.controller');

const router = Router();
router.use(publicLimiter);
const certificateId = validate({ params: idParams('certificate ID') });

router.get('/latest-event', events.getLatestPublic);
router.get('/events', validate({ query: eventsSchema.publicList }), events.listPublic);
router.get('/events/:id', validate({ params: eventsSchema.idParams }), events.getPublic);

router.get('/verify-certificate/:id', certificateId, certificates.verify);
router.get('/verify-certificate/:id/download', certificateId, certificates.download);

router.get('/impact-stats', stats.publicImpact);

module.exports = router;
