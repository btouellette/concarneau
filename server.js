// server.js

//TODO: consider setting up logging via winston (https://github.com/flatiron/winston)

// set up ======================================================================

// if this is a c9 project using argv rather than environment variable
// then run configurations configure appropriately
if(process.env.C9_PROJECT) {
	require('./config/c9');
}

var port = process.env.PORT || 8080;

// if we're behind an http proxy set up all requests to go through it
if(process.env.HTTP_PROXY) {
	var parsedURL = require('url').parse(process.env.HTTP_PROXY);
	var host = parsedURL && parsedURL.hostname ? parsedURL.hostname : '127.0.0.1';
	port = parsedURL && parsedURL.port ? parseInt(parsedURL.port, 10) : 8080;
	require('./config/proxy')(host, port);
}

// get all the tools we need
var express      = require('express');
var helmet       = require('helmet');
var app          = express();
var bodyParser   = require('body-parser');
var session      = require('express-session');
var compression  = require('compression');
var mongoose     = require('mongoose');
var passport     = require('passport');
var flash        = require('connect-flash');
var configDB     = require('./config/database');
var MongoStore   = require('connect-mongo')(session);

if (!process.env.EXPRESS_SESSION_SECRET) throw new Error('Missing session secret');

// configuration ===============================================================
if(process.env.MONGOOSE_DEBUG) {
	mongoose.set('debug', process.env.MONGOOSE_DEBUG);
}
//TODO: having issues if web connections come in before this is established
//      https://github.com/kcbanner/connect-mongo/issues/80
var sessionStore = new MongoStore({
	url: configDB.url,
	autoReconnect: true
});

mongoose.plugin(schema => { schema.options.usePushEach = true }); // MongoDB 3.6+ deprecates $pushAll, set flag for mongoose to avoid that operator
// connect to our database
const connectWithRetry = () => {
	mongoose.connect(configDB.url)
		.then(() => console.log('connected to mongo'))
		.catch((err) => {
			console.error('mongo failed to connect', err);
			setTimeout(connectWithRetry, 2500);
		});
}
connectWithRetry();

require('./config/passport')(passport); // pass passport for configuration

// set up our express application
app.use(helmet()); // set HTTP headers via Helmet
app.set('view engine', 'ejs'); // set up ejs for templating

if(!process.env.C9_PROJECT) {
	// redirect to https if the request isn't secured
	app.set('trust proxy', 1);
	// disabled as dns redirect + nginx-proxy is handling https
	if(process.env.ENFORCE_HTTPS) {
		app.use(function(req, res, next) {
			if((!req.secure || !req.host.startsWith('www.')) && !req.url.startsWith('.well-known/acme-challenge/')) {
				return res.redirect(process.env.SERVER_URL);
			}
			next();
		});
	}
} else {
	// temporary for C9 beta which does not correctly set the working directory
	// TODO: remove once bug is fixed
	app.set('views', '/home/ubuntu/workspace/views');
}
app.use(compression());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true })); // get info from html forms
//TODO: consider using static cache (https://github.com/isaacs/st)
// set one week caching on static content
app.use('/content', express.static(__dirname + '/content', { maxAge: 604800000 }));

// required for passport
const sessionMiddleware = session({
	secret: process.env.EXPRESS_SESSION_SECRET,
	cookie: { maxAge: 31536000, secure: true, httpOnly: true, sameSite: 'lax' },
	key: 'express.sid',
	store: sessionStore,
	resave: false,
	saveUninitialized: false
});
app.use(sessionMiddleware);
// Stored sessions created before the upgrade still carry the old cookie settings.
app.use((req, res, next) => {
	if (req.session?.cookie && (!req.session.cookie.secure || req.session.cookie.sameSite !== 'lax')) {
		req.session.cookie.secure = true;
		req.session.cookie.sameSite = 'lax';
		req.session.cookie.expires = new Date(Date.now() + 31536000);
		req.session.cookieUpgraded = true;
	}
	next();
});
app.use(passport.initialize());
app.use(passport.session()); // persistent login sessions
app.use(flash()); // use connect-flash for flash messages stored in session

// error handling ==============================================================
process.on('uncaughtException', function (err) {
	console.log(err);
});

// routes ======================================================================
// load our routes and pass in our app and fully configured passport
require('./app/routes')(app, passport);

// launch ======================================================================
var server = app.listen(port);
console.log('Server listening on port ' + port);

require('./app/gameserver')(server, sessionMiddleware);
