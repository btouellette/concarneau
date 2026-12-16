const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const session = require('express-session');
const { Passport } = require('passport');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const User = require('../app/models/user');
const socketAuth = require('../app/socket-auth');

test('legacy local password hashes remain valid', () => {
	const user = new User();
	user.local.password = User.generateHash('test').replace('$2b$', '$2a$');
	assert.ok(user.validPassword('test'));
	assert.ok(!user.validPassword('wrong'));
});

test('OAuth callback, signed sessions and WebSocket origin policy', async t => {
	process.env.TWITTER_SECRET = process.env.GOOGLE_SECRET = 'test';
	process.env.GOOGLE_CALLBACK = 'https://www.concarneau.net/auth/google/callback';
	const passport = new Passport();
	require('../config/passport')(passport);
	const user = new User({ google: { id: '123', token: 'test' } });
	t.mock.method(User, 'findOne', async filter => {
		assert.equal(filter['google.id'], '123');
		return user;
	});
	const google = passport._strategy('google');
	t.mock.method(google._oauth2, 'getOAuthAccessToken', (code, params, cb) => cb(null, 'test', null, {}));
	t.mock.method(google, 'userProfile', (token, cb) => cb(null, { id: '123' }));

	const app = express();
	const middleware = session({ name: 'express.sid', secret: randomBytes(32).toString('hex'),
		resave: false, saveUninitialized: false });
	app.use(middleware);
	app.use(passport.initialize());
	app.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'] }));
	app.get('/auth/google/callback', passport.authenticate('google', { successRedirect: '/game' }));
	const server = app.listen(0, '127.0.0.1');
	t.after(() => server.close());
	await once(server, 'listening');
	const base = 'http://127.0.0.1:' + server.address().port;
	const start = await fetch(base + '/auth/google', { redirect: 'manual' });
	const state = new URL(start.headers.get('location')).searchParams.get('state');
	assert.ok(state);
	const before = start.headers.get('set-cookie').split(';')[0];
	const result = await fetch(base + '/auth/google/callback?code=test&state=' + state, {
		headers: { cookie: before }, redirect: 'manual'
	});
	assert.equal(result.headers.get('location'), '/game');
	const cookie = result.headers.get('set-cookie').split(';')[0];
	const verify = (origin, value, staging = false) => new Promise(resolve => {
		const req = { url: '/?sid=unsigned', headers: { origin, cookie: value }, socket: {} };
		socketAuth(middleware, { findById: id => id === user.id && user }, staging)(
			{ req }, (ok, status) => resolve(ok ? 101 : status));
	});
	const prod = 'https://www.concarneau.net';
	const staging = 'https://staging.concarneau.net';
	assert.equal(await verify(prod, cookie), 101);
	assert.equal(await verify('https://concarneau.net', cookie), 101);
	assert.equal(await verify(prod, cookie + 'x'), 401);
	assert.equal(await verify(prod, ''), 401);
	assert.equal(await verify(prod, before), 401);
	assert.equal(await verify(undefined, cookie), 403);
	assert.equal(await verify(prod + '.example.org', cookie), 403);
	assert.equal(await verify(staging, cookie), 403);
	assert.equal(await verify(prod, cookie, true), 403);
	assert.equal(await verify(staging, cookie, true), 101);

	const previous = { LOCAL_ACCOUNTS_ONLY: process.env.LOCAL_ACCOUNTS_ONLY, SERVER_URL: process.env.SERVER_URL };
	t.after(() => {
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});
	process.env.LOCAL_ACCOUNTS_ONLY = 'true';
	process.env.SERVER_URL = 'https://localhost:8443';
	assert.equal(await verify('https://localhost:8443', cookie), 101);
	assert.equal(await verify('https://localhost:8444', cookie), 403);
	assert.equal(await verify(prod, cookie), 403);
});
