'use strict';
// Serverless v3 bundles AWS SDK v2, which ignores AWS_ENDPOINT_URL. Preloaded via
// NODE_OPTIONS by `stackwrangler sls3` so every service client uses the local endpoint.
const Module = require('module');

const endpoint = process.env.AWS_ENDPOINT_URL;

if (endpoint) {
	const load = Module._load;
	const patched = new WeakSet();
	Module._load = function (request) {
		const mod = load.apply(this, arguments);
		if (request === 'aws-sdk' && mod && mod.config && !patched.has(mod)) {
			patched.add(mod);
			mod.config.update({ endpoint, s3ForcePathStyle: true });
		}
		return mod;
	};
}
