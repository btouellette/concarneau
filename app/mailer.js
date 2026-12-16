const nodemailer = require('nodemailer');
const { googleAuth } = require('../config/auth');

module.exports = nodemailer.createTransport({
	service: 'gmail',
	auth: {
		type: 'OAuth2',
		user: 'concarneau.game@gmail.com',
		clientId: googleAuth.clientID,
		clientSecret: googleAuth.clientSecret,
		refreshToken: googleAuth.refreshToken
	}
});
