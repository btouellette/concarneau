const dbResult = require('./db-result');
/* jslint smarttabs:true */
const { TwitterApi } = require('twitter-api-v2');
var auth = require('../config/auth');
var mailer = require('./mailer');

// load up the gamestate model
var Tile = require('./models/tile');
var Gamestate = require('./models/gamestate');
var User = require('./models/user');

//TODO: matchmaking
//TODO: demo mode
//TODO: send update when players see game finish, when all have seen delete from db
//TODO: send error messages back to client if failure and report them back
//TODO: make sure that all items (current game, friends, etc) are kept in sync, consider just sending user and updating every time the user changes
//TODO: send e-mail on game start not just on turn start (to active player if not current user)
const validId = id => typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id);
var userToSocket = {};

const localOnly = process.env.LOCAL_ACCOUNTS_ONLY === 'true';
var twitter = localOnly ? null : new TwitterApi({
	appKey: auth.twitterAuth.consumerKey,
	appSecret: auth.twitterAuth.consumerSecret,
	accessToken: auth.twitterAuth.accessToken,
	accessSecret: auth.twitterAuth.accessTokenSecret
});

module.exports = function(server, sessionMiddleware) {
	// if the tile db is empty load in the tiles,
	dbResult(Tile.countDocuments({ expansion: 'base-game' }), function(err, count) {
		if(!err && count === 0) {
			Tile.loadTilesBase();
		}
	});
	dbResult(Tile.countDocuments({ expansion: 'inns-and-cathedrals' }), function(err, count) {
		if(!err && count === 0) {
			Tile.loadTilesIAC();
		}
	});
	dbResult(Tile.countDocuments({ expansion: 'traders-and-builders' }), function(err, count) {
		if(!err && count === 0) {
			Tile.loadTilesTAB();
		}
	});
	dbResult(Tile.countDocuments({ expansion: 'the-tower' }), function(err, count) {
		if(!err && count === 0) {
			Tile.loadTilesTT();
		}
	});

	var wsServer = require('ws').Server;
	var io = new wsServer({
		server: server,
		maxPayload: 64 * 1024,
		verifyClient: require('./socket-auth')(sessionMiddleware, User, process.env.CONCARNEAU_STAGING === 'true')
	});

	// for each new connection get the session and set up server callbacks
	io.on('connection', function (rawSocket, req) {
		// wrap the raw socket to dispatch specific events
		var WrappedSocket = function(rawSocket) {
			var callbacks = Object.create(null);
			var currentSocket = rawSocket;

			var init = function() {
				// dispatch to the right handlers
				currentSocket.onmessage = function(event) {
					try {
						const json = JSON.parse(event.data);
						if (typeof json.event !== 'string' || !Array.isArray(json.args) || json.event === 'disconnect') {
							return currentSocket.close(1008);
						}
						dispatch(json.event, json.args);
					} catch {
						currentSocket.close(1007);
					}
				};

				currentSocket.onclose = function() { dispatch('disconnect', null); };
				currentSocket.onopen = function() { dispatch('connect', null); };
			};

			this.on = function(event_name, callback) {
				if (!callbacks[event_name]) {
					callbacks[event_name] = [];
				}
				callbacks[event_name].push(callback);
				return this; // chainable
			};

			this.emit = function(event_name, ...event_args) {
				// Notification addresses and account details stay on the server.
				if (event_name === 'sending gamestate' || event_name === 'game started') {
					const game = event_args[0].toObject();
					for (const player of game.players) {
						if (player.user) player.user = { _id: player.user._id, username: player.user.username };
					}
					event_args[0] = game;
				}
				var payload = JSON.stringify({ event: event_name, args: event_args});
				currentSocket.send(payload); // send JSON data to socket
				return this;
			};

			this.setSocket = function(newSocket) {
				currentSocket.close();
				currentSocket = newSocket;
				init();
			}

			var dispatch = function(event_name, args) {
				if (!callbacks[event_name]) {
					return; // no callbacks for this event
				}
				if (!args) {
					args = [];
				}
				for (var i = 0; i < callbacks[event_name].length; i++) {
					callbacks[event_name][i](...args);
				}
			};

			init();
		};
		var socket = new WrappedSocket(rawSocket);

		let currentUser = req.user;
		console.log('user connected: ' + currentUser.username);
		if(userToSocket[currentUser._id]) {
			userToSocket[currentUser._id].push(socket);
		} else {
			userToSocket[currentUser._id] = [socket];
		}
		socket.on('disconnect', function() {
			console.log('user disconnected: ' + currentUser.username);
			// on disconnect remove update subscriptions
			if(userToSocket[currentUser._id].length === 1) {
				delete userToSocket[currentUser._id];
			} else {
				userToSocket[currentUser._id].splice(userToSocket[currentUser._id].indexOf(socket), 1);
			}
		});
		socket.on('new game', function(friends, expansions) {
			// pull the user information from the db again in case it has changed since the socket was established
			if (!Array.isArray(friends) || friends.length > 5 || !friends.every(validId) ||
				!Array.isArray(expansions) || !expansions.includes('base-game') ||
				!expansions.every(value => typeof value === 'string')) return;
			dbResult(User.findById(currentUser._id), function(err, currentUser) {
				if(err) { console.log('new game find user err: ' + err); }
				var gamestate = new Gamestate(); // create a new gamestate
				gamestate.initializeNewGame(currentUser, friends, expansions, function() {
					dbResult(gamestate.populate('placedTiles.tile activeTile.tile players.user',
					                   'cities.meepleOffset cloister farms.meepleOffset roads.meepleOffset tower.offset imageURL username'), function(err, gamestate) {
							if(err) { console.log('new game populate err: ' + err); }
							// get distinct list of user IDs in the game
							var distinctUserIDs = gamestate.players.map(function(player) { return player.user._id; }).filter(function(value, index, self) {
								return self.indexOf(value) === index;
							});
							// if players are active send them the new game
							for(var i = 0; i < distinctUserIDs.length; i++) {
								var socketArray = userToSocket[distinctUserIDs[i]];
								if(socketArray) {
									for(var k = 0; k < socketArray.length; k++) {
										socketArray[k].emit('game started', gamestate, currentUser._id);
									}
								}
							}
						}
					);
				});
			});
		});
		socket.on('load game', function(gameID) {
			if (!validId(gameID)) return;
			dbResult(Gamestate.findById(gameID), function(err, gamestate) {
				if(err) { console.log('load find err: ' + err); }
				if(gamestate && gamestate.userIsInGame(currentUser)) {
					dbResult(gamestate.populate('placedTiles.tile activeTile.tile unusedTiles players.user',
					                   'cities.meepleOffset farms.meepleOffset roads.meepleOffset cloister tower.offset imageURL username'), function(err, gamestate) {
							if(err) { console.log('load populate err: ' + err); }
							socket.emit('sending gamestate', gamestate, true);
						}
					);
				}
			});
		});
		socket.on('remove game', function(gameID) {
			if (!validId(gameID)) return;
			dbResult(Gamestate.findOneAndDelete({ _id: gameID, 'players.user': currentUser._id }), function(err, gamestate) {
				if(err || !gamestate) {
					console.log('remove game err: ' + err);
				} else if(gamestate.userIsInGame(currentUser)) {
					dbResult(gamestate.populate('players.user'), function(err, gamestate) {
						if(err) { console.log('remove game populate err: ' + err); }
						for(var i = 0; i < gamestate.players.length; i++) {
							User.findByIdAndUpdate(gamestate.players[i].user, { $pull: { activeGames: gamestate._id }}).exec().catch(() => console.error('User update failed'));
						}
					});
				}
			});
		});
		socket.on('sending move', function(gameID, move, autocomplete) {
			if (!validId(gameID)) return;
			console.log(`[${currentUser.username}] - got move`);
			dbResult(Gamestate.findById(gameID), function(err, gamestate) {
				if(err || !gamestate) {
					console.log('load find err: ' + err);
				} else if(move && gamestate.userIsActive(currentUser)) {
					console.log(`[${currentUser.username}] - found game`);
					gamestate.placeTile(move, function(err, gamestate) {
						console.log(`[${currentUser.username}] - placed tile`);
						if(err || !gamestate) {
							console.log('place tile err: ' + err);
						} else {
							gamestate.markModified('unusedTiles');
							gamestate.markModified('activeTile.tile');
							dbResult(gamestate.populate('placedTiles.tile activeTile.tile unusedTiles players.user',
							                   'cities.meepleOffset farms.meepleOffset roads.meepleOffset cloister tower.offset imageURL email_notifications twitter_notifications username local.email facebook.email google.email twitter.username'), function(err, gamestate) {
									if(err) {
										console.log('send move populate err: ' + err);
									} else {
										console.log(`[${currentUser.username}] - populated gamestate`);
										var activeUser, previousUser;
										for(var j = 0; j < gamestate.players.length; j++) {
											if(gamestate.players[j].active) {
												activeUser = gamestate.players[j].user;
												previousUser = gamestate.players[(j - 1 + gamestate.players.length) % gamestate.players.length].user;
												break;
											}
										}
										console.log(`[${currentUser.username}] - sending notifications`);
										// send notification to user if the user has changed and they are not actively connected
										if(!localOnly && activeUser && !userToSocket[activeUser._id] && activeUser.username !== previousUser.username) {
											var activeEmail = activeUser.local.email || activeUser.google.email || activeUser.facebook.email;
											// send e-mail notification if we have a valid e-mail and the user has the option enabled
											if(activeEmail && activeUser.email_notifications) {
												console.log(`[${currentUser.username}] - mailing`);
												mailer.sendMail({
													from: 'Concarneau <concarneau.game@gmail.com>',
													to: activeEmail,
													subject: 'Your turn!',
													text: 'There is a Concarneau game where it is your turn: ' + process.env.SERVER_URL //TODO: make this HTML
												}, function(err, res) {
													if(err) {
														console.log('e-mail failed: ' + err);
													}
												});
											}
											// send twitter notification if we have a valid twitter handle and the user has the option enabled
											if(activeUser.twitter.username && activeUser.twitter_notifications) {
												console.log(`[${currentUser.username}] - tweeting`);
												twitter.v2.tweet('@' + activeUser.twitter.username + ' There is a Concarneau game where it is your turn: ' + process.env.SERVER_URL + '?' + Math.floor(Math.random()*1000000))
												.catch(() => console.error('Twitter notification failed'));
											}
										}
										console.log(`[${currentUser.username}] - getting users`);
										// get distinct list of user IDs in the game
										var distinctUserIDs = gamestate.players.map(function(player) { return player.user._id; }).filter(function(value, index, self) {
											return self.indexOf(value) === index;
										});
										console.log(`[${currentUser.username}] - sending games`);
										// if players are active send them the new gamestate
										for(var i = 0; i < distinctUserIDs.length; i++) {
											var socketArray = userToSocket[distinctUserIDs[i]];
											if(socketArray) {
												for(var k = 0; k < socketArray.length; k++) {
													socketArray[k].emit('sending gamestate', gamestate, false);
												}
											}
										}
										console.log(`[${currentUser.username}] - done sending games`);
									}
								}
							);
						}
					}, autocomplete);
				}
			});
		});
		socket.on('add friend', function(username) {
			if (typeof username !== 'string') return;
			dbResult(User.findOne({ username: username }), function(err, user) {
				if(user) {
					var friendID = user._id;
					if(currentUser.friends.indexOf(user._id) === -1) {
						dbResult(User.findByIdAndUpdate(currentUser._id, { $addToSet: { friends: user._id }}), function(err, user) {
							if(!err && user) {
								socket.emit('friend added', username, friendID);
								currentUser = user;
							}
						});
					}
				} else {
					socket.emit('friend not found');
				}
			});
		});
		socket.on('remove friend', function(userID) {
			if (!validId(userID)) return;
			User.findByIdAndUpdate(currentUser._id, { $pull: { friends: userID }}).exec().catch(() => console.error('User update failed'));
		});
		socket.on('sending message', function(message, gameID) {
			if (!validId(gameID)) return;
			dbResult(Gamestate.findById(gameID), function(err, gamestate) {
				if(err) { console.log('message find err: ' + err); }
				if(gamestate && gamestate.userIsInGame(currentUser)) {
					// add the message to the gamestate, trimming to 200 characters and limiting message array length to 500
					message = message.substr(0,200);
					dbResult(Gamestate.findByIdAndUpdate(gameID, { $set: { lastModified: new Date() }, $push: { messages: { $each: [{ username: currentUser.username, message: message}], $slice: -500 }}}), function(err, gamestate) {
						dbResult(gamestate.populate('players.user'), function(err, gamestate) {
							if(err) { console.log('send message populate err: ' + err); }
							// get distinct list of user IDs in the game
							var distinctUserIDs = gamestate.players.map(function(player) { return player.user._id; }).filter(function(value, index, self) {
								return self.indexOf(value) === index;
							});
							// if players are active send them the new message
							for(var i = 0; i < distinctUserIDs.length; i++) {
								var socketArray = userToSocket[distinctUserIDs[i]];
								if(socketArray) {
									for(var k = 0; k < socketArray.length; k++) {
										socketArray[k].emit('message sent', message, currentUser.username, gamestate._id);
									}
								}
							}
						});
					});
				}
			});
		});
		socket.on('email notification', function(enabled) {
			dbResult(User.findByIdAndUpdate(currentUser._id, { $set: { email_notifications: enabled }}), function(err, user) {
				if(!err && user) {
					currentUser = user;
				}
			});
		});
		socket.on('twitter notification', function(enabled) {
			dbResult(User.findByIdAndUpdate(currentUser._id, { $set: { twitter_notifications: enabled }}), function(err, user) {
				if(!err && user) {
					currentUser = user;
				}
			});
		});
		socket.on('sound notification', function(enabled) {
			dbResult(User.findByIdAndUpdate(currentUser._id, { $set: { sound_notifications: enabled }}), function(err, user) {
				if(!err && user) {
					currentUser = user;
				}
			});
		});
		socket.on('collapsible menu', function(enabled) {
			dbResult(User.findByIdAndUpdate(currentUser._id, { $set: { collapsible_menu: enabled }}), function(err, user) {
				if(!err && user) {
					currentUser = user;
				}
			});
		});
		socket.on('dark mode', function(enabled) {
			dbResult(User.findByIdAndUpdate(currentUser._id, { $set: { dark_mode: enabled }}), function(err, user) {
				if(!err && user) {
					currentUser = user;
				}
			});
		});
		socket.on('preferred color', function(color) {
			if (['blue', 'green', 'purple', 'red', 'yellow', 'gray'].indexOf(color) !== -1) {
				dbResult(User.findByIdAndUpdate(currentUser._id, { $set: { preferred_color: color }}), function(err, user) {
					if(!err && user) {
						currentUser = user;
					}
				});
			}
		});
	});
};
