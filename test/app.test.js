const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { promisify } = require('node:util');
const sinon = require('sinon');
const mongoose = require('mongoose');
const { MongoStore } = require('connect-mongo');
const { MongoClient } = require('mongodb');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongoServer;
let app;
let server;
let baseUrl;
let mongoClientCount;

// Other test files may replace global.fetch with stubs, so hold on to the real one.
const realFetch = global.fetch;

// fetch follows redirects by default; the tests check the first response.
async function get(path) {
  const res = await realFetch(`${baseUrl}${path}`, { redirect: 'manual' });
  return { status: res.status, body: await res.text() };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  const mockMongoDBUri = await mongoServer.getUri();
  process.env.MONGODB_URI = mockMongoDBUri;
  // If we require the app at the beginning of this file
  // it will try to connect to the database before the
  // MongoMemoryServer is started which can cause the tests to fail
  // Hence we are making an exception for linting this require statement
  /* eslint-disable global-require */
  const connectSpy = sinon.spy(MongoClient.prototype, 'connect');
  const createStoreSpy = sinon.spy(MongoStore, 'create');
  app = require('../app');
  mongoClientCount = connectSpy.callCount;
  connectSpy.restore();
  const [sessionStore] = createStoreSpy.returnValues;
  createStoreSpy.restore();
  server = app.listen(0);
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  // The session store answers only after it has created its index.
  await promisify(sessionStore.get).call(sessionStore, 'no-session');
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
  if (mongoServer) {
    await mongoose.disconnect();
    await mongoServer.stop();
  }
});

describe('MongoDB client', () => {
  it('should be shared by mongoose and the session store', () => {
    assert.equal(mongoClientCount, 1);
  });
});

describe('GET /', () => {
  it('should return 200 OK', async () => {
    const res = await get('/');
    assert.equal(res.status, 200);
    assert.match(res.body, /<\/html>\s*$/);
  });
});

describe('GET /login', () => {
  it('should return 200 OK', async () => {
    const res = await get('/login');
    assert.equal(res.status, 200);
    assert.match(res.body, /<\/html>\s*$/);
  });
});

describe('GET /signup', () => {
  it('should return 200 OK', async () => {
    const res = await get('/signup');
    assert.equal(res.status, 200);
    assert.match(res.body, /<\/html>\s*$/);
  });
});

describe('GET /forgot', () => {
  it('should return 200 OK', async () => {
    const res = await get('/forgot');
    assert.equal(res.status, 200);
    assert.match(res.body, /<\/html>\s*$/);
  });
});

describe('GET /contact', () => {
  it('should return 200 OK', async () => {
    const res = await get('/contact');
    assert.equal(res.status, 200);
    assert.match(res.body, /<\/html>\s*$/);
  });
});

describe('POST /contact', () => {
  it('has a stricter rate limit than GET /contact', async () => {
    // The app sends the session cookie only over HTTPS when BASE_URL is https.
    const https = { 'X-Forwarded-Proto': 'https' };
    const page = await realFetch(`${baseUrl}/contact`, { headers: https });
    const [, csrfToken] = (await page.text()).match(/name="_csrf" value="([^"]+)"/);
    const res = await realFetch(`${baseUrl}/contact`, {
      method: 'POST',
      headers: { ...https, Cookie: page.headers.getSetCookie()[0].split(';')[0] },
      // The empty message stops the controller from sending an email.
      body: new URLSearchParams({ _csrf: csrfToken, message: '' }),
      redirect: 'manual',
    });
    await res.text();
    assert.equal(res.status, 302);
    assert.ok(Number(res.headers.get('ratelimit-limit')) < Number(page.headers.get('ratelimit-limit')));
  });
});

describe('GET /random-url', () => {
  it('should return 404', async () => {
    const res = await get('/reset');
    assert.equal(res.status, 404);
    assert.equal(res.body, 'Page Not Found');
  });
});

describe('QuickBooks link routes require login', () => {
  ['/auth/quickbooks', '/auth/quickbooks/callback'].forEach((route) => {
    it(`GET ${route} redirects to /login`, async () => {
      const res = await realFetch(`${baseUrl}${route}`, { redirect: 'manual' });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), '/login');
    });
  });
});

describe('Other core GET routes do not cause errors', () => {
  const routes = ['/logout', '/login/2fa', '/login/2fa/totp', '/login/webauthn-start', '/login/verify/testtoken', '/reset/testtoken', '/account', '/account/verify', '/account/verify/testtoken', '/account/2fa/totp/setup', '/account/webauthn/register', '/auth/failure'];

  routes.forEach((route) => {
    it(`GET ${route}`, async () => {
      const res = await get(route);
      assert.ok(res.status < 500, `Expected non-5xx status for ${route} but got ${res.status}`);
      assert.notEqual(res.body.trim(), '', `Expected a non-empty body for ${route}`);
    });
  });
});
