const crypto = require('crypto');
const { pool } = require('../../config/database');
const { notFound } = require('../../common/errors');
const { sendOk, paginationMeta, splitCount } = require('../../common/http');
const repository = require('./gallery.repository');

const matchesEtag = (header, etag) => {
    if (!header) return false;
    const target = etag.replace(/^W\//, '');
    return header.split(',').some((part) => {
        const tag = part.trim();
        return tag === '*' || tag.replace(/^W\//, '') === target;
    });
};

// Simple CRUD without business rules, so there is no service layer here.
module.exports = {
    list: async (req, res) => {
        const raw = await repository.list(pool, req.valid.query);
        const fallbackTotal = !raw.length && req.valid.query.offset > 0 ? await repository.count(pool) : 0;
        const { rows, total } = splitCount(raw, fallbackTotal);
        sendOk(res, { pagination: paginationMeta(total, req.valid.query), data: rows });
    },
    getImage: async (req, res) => {
        const image = await repository.findImage(pool, req.valid.params.id);
        if (!image) throw notFound('Image not found.');
        const etag = `"${crypto.createHash('sha256').update(image.image_data).digest('hex').slice(0, 32)}"`;
        res.set({
            'Content-Type': image.image_type,
            'Cache-Control': 'public, max-age=86400, immutable',
            'Cross-Origin-Resource-Policy': 'cross-origin',
            ETag: etag,
        });
        if (matchesEtag(req.headers['if-none-match'], etag)) return res.status(304).end();
        return res.send(image.image_data);
    },
    create: async (req, res) =>
        sendOk(res, { httpStatus: 201, message: 'Activity published.', data: await repository.insert(pool, req.valid.body, req.user.userId) }),
    remove: async (req, res) => {
        if (!(await repository.remove(pool, req.valid.params.id))) throw notFound('Gallery post not found.');
        sendOk(res, { message: 'Activity removed.' });
    },
};
