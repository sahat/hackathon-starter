const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongoServer;
let app;
let server;
let baseUrl;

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
  app = require('../app');
  server = app.listen(0);
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
  if (mongoServer) {
    await mongoServer.stop();
  }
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

describe('Microsoft OneDrive API route requires login', () => {
  it('GET /api/microsoft/onedrive redirects to /login', async () => {
    const res = await realFetch(`${baseUrl}/api/microsoft/onedrive`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login');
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
