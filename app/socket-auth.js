const { ServerResponse } = require('node:http');

module.exports = function socketAuth(sessionMiddleware, User, staging) {
	const origins = new Set();
	if (staging) {
		origins.add('https://staging.concarneau.net');
	} else if (process.env.LOCAL_ACCOUNTS_ONLY === 'true') {
		const url = new URL(process.env.SERVER_URL);
		if (url.protocol !== 'https:') throw new Error('SERVER_URL must use HTTPS');
		origins.add(url.origin);
	} else {
		origins.add('https://concarneau.net');
		origins.add('https://www.concarneau.net');
	}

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
