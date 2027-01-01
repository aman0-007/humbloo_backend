/** Fails a test when the API answers differently from what docs/openapi describes. */
const assert = require('node:assert/strict');
const { loadOpenApi } = require('../../src/config/openapi');

const document = loadOpenApi();
const EVERYWHERE = [400, 401, 413, 415, 429, 503]; // described once in base.yaml
const FORMATS = {
    uuid: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
    date: /^\d{4}-\d\d-\d\d$/,
    'date-time': /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,
};

// Paths without placeholders first, so /events/check-in is not taken for /events/{id}.
const paths = Object.entries(document.paths)
    .map(([path, methods]) => ({ methods, placeholders: path.split('{').length, pattern: new RegExp(`^${path.replace(/{\w+}/g, '[^/]+')}$`) }))
    .sort((a, b) => a.placeholders - b.placeholders);

const typeOf = (value) => {
    if (Array.isArray(value)) return 'array';
    return Number.isInteger(value) ? 'integer' : typeof value;
};

/** Differences between a value and its schema, as readable lines. */
function differences(schema, value, at) {
    if (value === null) return schema.nullable ? [] : [`${at} is null but not documented as nullable`];
    if (schema.allOf) return schema.allOf.flatMap((part) => differences(part, value, at));
    if (schema.$ref) return differences(document.components.schemas[schema.$ref.split('/').pop()], value, at);

    const type = typeOf(value);
    if (schema.type !== type && !(schema.type === 'number' && type === 'integer')) return [`${at} is ${type}, documented as ${schema.type}`];
    if (schema.enum && !schema.enum.includes(value)) return [`${at} has the undocumented value ${JSON.stringify(value)}`];
    if (schema.format && !FORMATS[schema.format].test(value)) return [`${at} is not a ${schema.format}: ${value}`];
    if (type === 'array') return value.flatMap((item, i) => differences(schema.items, item, `${at}[${i}]`));
    if (type !== 'object') return [];
    return [
        ...(schema.required || []).filter((name) => !(name in value)).map((name) => `${at}.${name} is missing`),
        ...Object.entries(value).flatMap(([name, item]) =>
            schema.properties[name] ? differences(schema.properties[name], item, `${at}.${name}`) : [`${at}.${name} is not documented`]
        ),
    ];
}

function assertDocumented(method, url, { status, body }) {
    const path = url.split('?')[0].replace(/(.)\/$/, '$1');
    const operation = paths.find((p) => p.pattern.test(path) && p.methods[method.toLowerCase()])?.methods[method.toLowerCase()];
    if (!operation || typeof body !== 'object') return;
    const response = operation.responses[status];
    if (!response && EVERYWHERE.includes(status)) return;
    assert.ok(response, `${method} ${path} answered ${status}, which is not documented`);
    const schema = response.content['application/json'].schema;
    assert.deepEqual(differences(schema, body, 'body'), [], `${method} ${path} (${status}) does not match docs/openapi`);
}

module.exports = { assertDocumented };
