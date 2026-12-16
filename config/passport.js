const LocalStrategy = require('passport-local').Strategy;
const TwitterStrategy = require('passport-oauth1').Strategy;
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const User = require('../app/models/user');
const { googleAuth, twitterAuth } = require('./auth');

module.exports = function(passport) {
	passport.serializeUser((user, done) => done(null, user.id));
	passport.deserializeUser((id, done) => {
		User.findById(id).populate([
			{
				path: 'activeGames',
				select: 'players.user players.active started finished unusedTiles lastModified',
				populate: { path: 'players.user', select: 'username' }
			},
			{ path: 'friends', select: 'username' }
		]).then(user => done(null, user || false), done);
	});

	const options = { usernameField: 'email', passReqToCallback: true };
	passport.use('local-login', new LocalStrategy(options, async (req, email, password, done) => {
		try {
			const user = await User.findOne({ 'local.email': email.toLowerCase() });
			if (!user?.validPassword(password)) {
				return done(null, false, req.flash('loginMessage', 'Invalid email or password.'));
			}
			done(null, user);
		} catch (err) {
			done(err);
		}
	}));

	passport.use('local-signup', new LocalStrategy(options, async (req, email, password, done) => {
		try {
			if (req.user?.local.email) return done(null, req.user);
			email = email.toLowerCase();
			if (await User.exists({ 'local.email': email })) {
				return done(null, false, req.flash('signupMessage', 'That email is already taken.'));
			}
			const user = req.user || new User();
			user.local.email = email;
			user.local.password = User.generateHash(password);
			done(null, await user.save());
		} catch (err) {
			done(err);
		}
	}));

	if (process.env.LOCAL_ACCOUNTS_ONLY === 'true') return;

	async function socialLogin(req, provider, account, done) {
		try {
			if (!account.id) return done(null, false);
			const existing = await User.findOne({ [provider + '.id']: account.id });
			if (existing && req.user && !existing._id.equals(req.user._id)) return done(null, false);
			if (existing?.[provider].token) return done(null, existing);
			const user = req.user || existing || new User();
			user[provider] = account;
			done(null, await user.save());
		} catch (err) {
			done(err);
		}
	}

	passport.use('twitter', new TwitterStrategy({
		requestTokenURL: 'https://api.twitter.com/oauth/request_token',
		accessTokenURL: 'https://api.twitter.com/oauth/access_token',
		userAuthorizationURL: 'https://api.twitter.com/oauth/authenticate',
		consumerKey: twitterAuth.consumerKey,
		consumerSecret: twitterAuth.consumerSecret,
		callbackURL: twitterAuth.callbackURL,
		skipUserProfile: true,
		passReqToCallback: true
	}, function(req, token, tokenSecret, params, profile, done) {
		// Twitter includes identity in the signed access-token response.
		socialLogin(req, 'twitter', {
			id: params.user_id, token, username: params.screen_name, displayName: params.screen_name
		}, done);
	}));

	passport.use(new GoogleStrategy({
		clientID: googleAuth.clientID,
		clientSecret: googleAuth.clientSecret,
		callbackURL: googleAuth.callbackURL,
		state: true,
		passReqToCallback: true
	}, (req, token, refreshToken, profile, done) => {
		socialLogin(req, 'google', {
			id: profile.id, token, name: profile.displayName,
			email: profile.emails?.[0]?.value?.toLowerCase() || ''
		}, done);
	}));
};
