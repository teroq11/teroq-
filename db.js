// web/lib/db.js
const { MongoClient } = require('mongodb');

// Reuse one connection between requests (serverless functions restart often)
const cache = global._mongo || (global._mongo = { promise: null });

function getDb() {
  if (!cache.promise) {
    const client = new MongoClient(process.env.MONGO_URI);
    cache.promise = client.connect().then(c => c.db(process.env.MONGO_DB || 'kerala_bot'));
  }
  return cache.promise;
}

module.exports = { getDb };
