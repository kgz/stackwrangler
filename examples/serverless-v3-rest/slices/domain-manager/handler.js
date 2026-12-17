'use strict';

exports.handler = async (event) => ({
	statusCode: 200,
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ ok: true, path: event.path, resource: event.resource }),
});
