'use strict';
// Serverless v3 bundles AWS SDK v2, which ignores AWS_ENDPOINT_URL. Preloaded via
// NODE_OPTIONS by `stackwrangler sls3` so every service client uses the local endpoint.
const Module = require('module');

const endpoint = process.env.AWS_ENDPOINT_URL;

if (endpoint) {
	// Child node processes inherit the env; announce once per `sls3` run.
	if (!process.env.SLS3_PRELOAD_ANNOUNCED) {
		process.env.SLS3_PRELOAD_ANNOUNCED = '1';
		process.stderr.write(`sls3 preload active: endpoint=${endpoint}\n`);
	}

	// Every SDK entry point (`aws-sdk`, `aws-sdk/clients/*`) loads lib/node_loader, which
	// returns the shared core object. Patch it there so deep imports such as
	// `aws-sdk/clients/s3` are covered too. `AWS.config` is replaced late in node_loader and
	// circular requires return the core early, so patch whichever config object is current.
	const patched = new WeakSet();
	const load = Module._load;
	Module._load = function (request, parent) {
		const mod = load.apply(this, arguments);
		if (
			typeof request === 'string' &&
			/(^|[\\/])node_loader$/.test(request) &&
			parent &&
			/[\\/]aws-sdk[\\/]/.test(parent.filename || '') &&
			mod.config &&
			!patched.has(mod.config)
		) {
			patched.add(mod.config);
			mod.config.update({ endpoint, s3ForcePathStyle: true });
		}
		return mod;
	};
}
