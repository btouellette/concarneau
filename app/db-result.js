// Preserve the game's error-first callbacks with promise-based Mongoose.
module.exports = function dbResult(operation, callback) {
	return operation.then(value => callback(null, value), callback)
		.catch(err => console.error('Database callback failed', err.name));
};
