const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { expect } = require('chai');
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

function setupApp(controller) {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false }));

  // Set a dummy CSRF token for all requests
  app.use((req, res, next) => {
    req.flash = (type, msg) => {
      req.session[type] = msg;
    };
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
      json: () => Promise.resolve({ tokenProperties: { valid: true } }),
    });
    global.fetch = fetchStub;

    rendered = undefined;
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
  });

  describe('POST /contact', () => {
    it('rejects missing name/email for unknown user', async () => {
      const res = await postContact({ _csrf: 'testcsrf', name: '', email: '', message: 'Hello', 'g-recaptcha-response': 'token' });
      await assertRedirectsToContact(res);
      expect(sendMailStub.called).to.be.false;
    });

    it('rejects missing message', async () => {
      const res = await postContact({ _csrf: 'testcsrf', name: 'Test', email: 'test@example.com', message: '', 'g-recaptcha-response': 'token' });
      await assertRedirectsToContact(res);
      expect(sendMailStub.called).to.be.false;
    });

    it('rejects missing reCAPTCHA', async () => {
      const res = await postContact({ _csrf: 'testcsrf', name: 'Test', email: 'test@example.com', message: 'Hello', 'g-recaptcha-response': '' });
      await assertRedirectsToContact(res);
      expect(sendMailStub.called).to.be.false;
    });

    it('sends email if all fields are valid', async () => {
      const res = await postContact({ _csrf: 'testcsrf', name: 'Test', email: 'test@example.com', message: 'Hello', 'g-recaptcha-response': 'token' });
      await assertRedirectsToContact(res);
      expect(sendMailStub.calledOnce).to.be.true;
    });

    it('handles reCAPTCHA failure', async () => {
      fetchStub.resolves({ json: () => Promise.resolve({ tokenProperties: { valid: false } }) });
      const res = await postContact({ _csrf: 'testcsrf', name: 'Test', email: 'test@example.com', message: 'Hello', 'g-recaptcha-response': 'token' });
      await assertRedirectsToContact(res);
      expect(sendMailStub.called).to.be.false;
    });
  });
});
