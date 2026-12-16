const { ServerResponse } = require('node:http');

module.exports = function socketAuth(sessionMiddleware, User, staging) {
	const origins = new Set(staging
		? ['https://staging.concarneau.net']
		: ['https://concarneau.net', 'https://www.concarneau.net']);

	return function verifyClient({ req }, done) {
		if (!origins.has(req.headers.origin)) return done(false, 403);

		// Use the same signed cookie, expiry and store checks as HTTP.
		sessionMiddleware(req, new ServerResponse(req), async err => {
			if (err) return done(false, 503);
			const id = req.session?.passport?.user;
			if (!id) return done(false, 401);
			try {
				req.user = await User.findById(id);
			} catch {
				return done(false, 503);
			}
			if (!req.user) return done(false, 401);
			done(true);
		});
	};
};
