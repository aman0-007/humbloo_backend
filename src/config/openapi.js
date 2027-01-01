/** Builds the OpenAPI document from docs/openapi/*.yaml. */
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const DOCS_DIR = path.join(__dirname, '../../docs/openapi');
const read = (name) => YAML.parse(fs.readFileSync(path.join(DOCS_DIR, name), 'utf8'));

function loadOpenApi() {
    const document = read('base.yaml');
    Object.assign(document.components, read('schemas.yaml'));
    document.paths = Object.assign({}, ...['auth', 'public', 'volunteer', 'admin'].map((name) => read(`${name}.yaml`).paths));
    // Every error has the same body, so the files only describe when it happens.
    const errorContent = { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } };
    for (const operation of Object.values(document.paths).flatMap((path) => Object.values(path))) {
        for (const [status, response] of Object.entries(operation.responses)) {
            if (Number(status) >= 400) response.content = errorContent;
        }
    }
    return document;
}

module.exports = { loadOpenApi };
