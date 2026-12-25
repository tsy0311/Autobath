const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');
const { publicDisplayName, publicReview } = require('../routes/publicReview');

test('display names minimize identifying details, including mononyms and invalid name input', () => {
  assert.equal(publicDisplayName('  Alice   Brown Smith  '), 'Alice B.');
  assert.equal(publicDisplayName('李 小 明'), '李 小.');
  assert.equal(publicDisplayName('Alice'), 'A.');
  assert.equal(publicDisplayName('alice@example.test'), 'Customer');
  assert.equal(publicDisplayName('0123456789'), 'Customer');
  assert.equal(publicDisplayName(''), 'Customer');
  assert.equal(publicDisplayName(null), 'Customer');
});

test('public service route retains approved-only query and statistics, never exposing private fields', () => {
  // Register the actual router against synthetic Express and SQLite stubs:
  // no backend process, real database, or network needed.
  const handlers = {};
  const router = {};
  for (const method of ['get', 'post', 'put', 'delete']) {
    router[method] = (path, handler) => { handlers[method + ' ' + path] = handler; };
  }
  const row = {
    id: 1, customer_id: 42, customer_name: 'Alice Brown Smith',
    customer_email: 'alice@example.test', booking_id: 7, rating: 5,
    title: 'Great', comment: 'Good work', photos: '["sample.jpg"]',
    is_verified: 1, created_at: '2000-01-01', internal_note: 'private',
  };
  const stats = { total_reviews: 1, average_rating: 5, five_star: 1, four_star: 0, three_star: 0, two_star: 0, one_star: 0 };
  const db = {
    all(query, params, cb) {
      assert.match(query, /r\.is_approved = 1/);
      assert.equal(params[0], 'service-1');
      cb(null, [row]);
    },
    get(query, params, cb) {
      assert.match(query, /is_approved = 1/);
      cb(null, stats);
    },
  };
  const module = { exports: {} };
  runInNewContext(readFileSync(resolve(__dirname, '../routes/reviews.js'), 'utf8'), {
    module, console,
    require(name) {
      if (name === 'express') return { Router: () => router };
      if (name === '../database/init') return { db };
      if (name === './publicReview') return { publicReview };
      throw Error('Unexpected module: ' + name);
    },
  });
  let result;
  handlers['get /service/:serviceId']({ params: { serviceId: 'service-1' }, query: {} }, {
    json(payload) { result = JSON.parse(JSON.stringify(payload)); },
  });
  assert.deepEqual(result.reviews, [{
    id: 1, customer_name: 'Alice B.', rating: 5, title: 'Great', comment: 'Good work',
    photos: ['sample.jpg'], is_verified: 1, created_at: '2000-01-01',
  }]);
  assert.equal(result.statistics.totalReviews, 1);
  assert.equal(result.statistics.averageRating, 5);
  assert.equal(result.statistics.ratingDistribution[5], 1);
});
