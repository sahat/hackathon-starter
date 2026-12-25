const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const sinon = require('sinon');
const express = require('express');
const session = require('express-session');
const contactController = require('../controllers/contact');

let app;
let server;
let baseUrl;
let sendMailStub;
let fetchStub;
let rendered;
let flashed;
let currentUser;
const OLD_ENV = { ...process.env };
// The tests stub global.fetch for reCAPTCHA, so requests to the app use the real one.
const realFetch = global.fetch;

function postContact(fields) {
  return realFetch(`${baseUrl}/contact`, {
    method: 'POST',
    body: new URLSearchParams(fields),
    redirect: 'manual',
  });
}

async function assertRedirectsToContact(res) {
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/contact');
  // Read the body so the connection is freed.
  await res.text();
}

// Check the number of errors, not their text, so the wording can change.
function assertErrorCount(count) {
  assert.deepEqual(Object.keys(flashed), ['errors']);
  assert.equal(flashed.errors.length, count);
  flashed.errors.forEach((error) => assert.ok(error.msg));
}

function setupApp(controller) {
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false }));

  // Set a dummy CSRF token for all requests
  app.use((req, res, next) => {
    req.flash = (type, msg) => {
      (flashed[type] ||= []).push(...[msg].flat());
    };
    req.user = currentUser;
    req.csrfToken = () => 'testcsrf';
    // Record the view and data instead of rendering the template.
    res.render = (view, options) => {
      rendered = { view, options };
      res.status(200).send('Contact Form');
    };
    next();
  });

  app.get('/contact', controller.getContact);
  app.post('/contact', controller.postContact);
  return app;
}

describe('Contact Controller', () => {
  before(() => {
    process.env.SITE_CONTACT_EMAIL = 'test@example.com';
    process.env.GOOGLE_RECAPTCHA_SITE_KEY = 'dummy';
    process.env.GOOGLE_API_KEY = 'dummy';
    process.env.GOOGLE_PROJECT_ID = 'dummy-project';
  });

  beforeEach(async () => {
    // Stub nodemailerConfig.sendMail
    sendMailStub = sinon.stub().resolves();
    // Patch require cache for nodemailerConfig
    const nodemailerConfig = require.cache[require.resolve('../config/nodemailer')];
    if (nodemailerConfig) {
      nodemailerConfig.exports.sendMail = sendMailStub;
    }

    // Stub global fetch for reCAPTCHA
    fetchStub = sinon.stub().resolves({
      json: () => Promise.resolve({ tokenProperties: { valid: true }, riskAnalysis: { score: 0.9 } }),
    });
    global.fetch = fetchStub;

    rendered = undefined;
    flashed = {};
    currentUser = undefined;
    app = setupApp(contactController);
    server = app.listen(0);
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    sinon.restore();
    if (sendMailStub) sendMailStub.resetHistory();
    global.fetch = realFetch;
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => {
        server.close(resolve);
      });
      server = undefined;
    }
  });

  after(() => {
    // Restore only the specific env vars set in before() rather than replacing
    // the entire process.env object. Replacing process.env loses variables set
    // by process.loadEnvFile() in other test files (e.g. BASE_URL), which
    // breaks any test that loads a module using those vars after this suite runs.
    for (const key of ['SITE_CONTACT_EMAIL', 'GOOGLE_RECAPTCHA_SITE_KEY', 'GOOGLE_API_KEY', 'GOOGLE_PROJECT_ID']) {
      if (key in OLD_ENV) {
        process.env[key] = OLD_ENV[key];
      } else {
        delete process.env[key];
      }
    }
  });

  describe('GET /contact', () => {
    it('renders the contact form', async () => {
      const res = await realFetch(`${baseUrl}/contact`);
      assert.equal(res.status, 200);
      await res.text();
      assert.deepEqual(rendered, {
        view: 'contact',
        options: { title: 'Contact', sitekey: 'dummy', unknownUser: true },
      });
    });

    it('does not treat a logged-in user as unknown', async () => {
      currentUser = { email: 'user@example.com', profile: { name: 'Logged In' } };
      const res = await realFetch(`${baseUrl}/contact`);
      assert.equal(res.status, 200);
      await res.text();
      assert.equal(rendered.options.unknownUser, false);
    });
  });

  describe('POST /contact', () => {
    const validFields = { _csrf: 'testcsrf', name: 'Test', email: 'test@example.com', message: 'Hello', 'g-recaptcha-response': 'token' };

    it('rejects missing name/email for unknown user', async () => {
      const res = await postContact({ ...validFields, name: '', email: '' });
      await assertRedirectsToContact(res);
      assertErrorCount(2);
      assert.equal(sendMailStub.called, false);
    });

    it('rejects an invalid email address', async () => {
      const res = await postContact({ ...validFields, email: 'not-an-email' });
      await assertRedirectsToContact(res);
      assertErrorCount(1);
      assert.equal(sendMailStub.called, false);
    });

    it('rejects missing message', async () => {
      const res = await postContact({ ...validFields, message: '' });
      await assertRedirectsToContact(res);
      assertErrorCount(1);
      assert.equal(sendMailStub.called, false);
    });

    it('rejects missing reCAPTCHA', async () => {
      const res = await postContact({ ...validFields, 'g-recaptcha-response': '' });
      await assertRedirectsToContact(res);
      assertErrorCount(1);
      assert.equal(fetchStub.called, false);
      assert.equal(sendMailStub.called, false);
    });

    ['name', 'email', 'message', 'g-recaptcha-response'].forEach((field) => {
      it(`rejects a request without the ${field} field`, async () => {
        const fields = { ...validFields };
        delete fields[field];
        const res = await postContact(fields);
        await assertRedirectsToContact(res);
        assertErrorCount(1);
        assert.equal(sendMailStub.called, false);
      });
    });

    it('does not send email if the message is an object', async () => {
      sinon.stub(console, 'error');
      const fields = { ...validFields, 'message[path]': '/some/file' };
      delete fields.message;
      const res = await postContact(fields);
      await res.text();
      assert.equal(sendMailStub.called, false);
    });

    it('sends email if all fields are valid', async () => {
      const res = await postContact(validFields);
      await assertRedirectsToContact(res);
      assert.deepEqual(flashed, {});
      assert.equal(JSON.parse(fetchStub.firstCall.args[1].body).event.token, 'token');
      assert.equal(sendMailStub.calledOnce, true);
      const { mailOptions } = sendMailStub.firstCall.args[0];
      assert.equal(mailOptions.to, 'test@example.com');
      assert.equal(mailOptions.from, 'Test <test@example.com>');
      assert.equal(mailOptions.text, 'Hello');
    });

    it('sends email from the account of a logged-in user', async () => {
      currentUser = { email: 'user@example.com', profile: { name: 'Logged In' } };
      const res = await postContact({ ...validFields, name: 'Someone Else', email: 'else@example.com' });
      await assertRedirectsToContact(res);
      assert.deepEqual(flashed, {});
      assert.equal(sendMailStub.calledOnce, true);
      assert.equal(sendMailStub.firstCall.args[0].mailOptions.from, 'Logged In <user@example.com>');
    });

    it('sends email for a logged-in user without a profile name', async () => {
      currentUser = { email: 'user@example.com', profile: {} };
      const res = await postContact({ _csrf: 'testcsrf', message: 'Hello', 'g-recaptcha-response': 'token' });
      await assertRedirectsToContact(res);
      assert.deepEqual(flashed, {});
      assert.equal(sendMailStub.calledOnce, true);
      const { from } = sendMailStub.firstCall.args[0].mailOptions;
      assert.match(from, /<user@example\.com>$/);
      assert.doesNotMatch(from, /undefined/);
    });

    it('passes an error from sendMail to the error handler', async () => {
      sinon.stub(console, 'error');
      sendMailStub.rejects(new Error('mail provider down'));
      const res = await postContact(validFields);
      await res.text();
      assert.equal(sendMailStub.calledOnce, true);
      assert.equal(res.status, 500);
      assert.equal(res.headers.get('location'), null);
    });

    it('handles reCAPTCHA failure', async () => {
      fetchStub.resolves({ json: () => Promise.resolve({ tokenProperties: { valid: false } }) });
      const res = await postContact(validFields);
      await assertRedirectsToContact(res);
      assertErrorCount(1);
      assert.equal(sendMailStub.called, false);
    });

    it('handles a reCAPTCHA request error', async () => {
      sinon.stub(console, 'error');
      fetchStub.rejects(new Error('network down'));
      const res = await postContact(validFields);
      await assertRedirectsToContact(res);
      assertErrorCount(1);
      assert.equal(sendMailStub.called, false);
    });
  });

  describe('without a reCAPTCHA site key', () => {
    beforeEach(() => {
      delete process.env.GOOGLE_RECAPTCHA_SITE_KEY;
      sinon.stub(console, 'warn');
    });

    afterEach(() => {
      process.env.GOOGLE_RECAPTCHA_SITE_KEY = 'dummy';
    });

    it('renders the contact form with a null site key', async () => {
      const res = await realFetch(`${baseUrl}/contact`);
      assert.equal(res.status, 200);
      await res.text();
      assert.equal(rendered.options.sitekey, null);
    });

    it('sends email without calling reCAPTCHA', async () => {
      const res = await postContact({ _csrf: 'testcsrf', name: 'Test', email: 'test@example.com', message: 'Hello' });
      await assertRedirectsToContact(res);
      assert.deepEqual(flashed, {});
      assert.equal(fetchStub.called, false);
      assert.equal(sendMailStub.calledOnce, true);
    });
  });
});
