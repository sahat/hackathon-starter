const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const pug = require('pug');
const sinon = require('sinon');
const apiController = require('../controllers/api');

function createReq() {
  return {
    user: {
      tokens: [
        { kind: 'google', accessToken: 'google-access-token' },
        { kind: 'microsoft', accessToken: 'microsoft-access-token' },
      ],
    },
    flash: sinon.spy(),
  };
}

function createRes() {
  return {
    render: sinon.spy(),
    redirect: sinon.spy(),
  };
}

describe('Microsoft OneDrive API example', () => {
  afterEach(() => {
    sinon.restore();
  });

  it('renders the OneDrive files returned by Microsoft Graph', async () => {
    const files = [
      { name: 'Documents', webUrl: 'https://onedrive.example/Documents', folder: { childCount: 2 } },
      { name: 'notes.txt', webUrl: 'https://onedrive.example/notes.txt', file: { mimeType: 'text/plain' } },
    ];
    const fetchStub = sinon.stub(global, 'fetch').resolves({
      ok: true,
      json: async () => ({ value: files }),
    });
    const req = createReq();
    const res = createRes();

    await apiController.getMicrosoftOneDrive(req, res);

    assert.equal(fetchStub.calledOnce, true);
    const [url, options] = fetchStub.firstCall.args;
    assert.match(url, /^https:\/\/graph\.microsoft\.com\/v1\.0\/me\/drive\/root\/children/);
    assert.equal(options.headers.Authorization, 'Bearer microsoft-access-token');
    assert.equal(res.render.calledOnce, true);
    assert.equal(res.render.firstCall.args[0], 'api/microsoft-onedrive');
    assert.deepEqual(res.render.firstCall.args[1].files, files);
    assert.equal(res.redirect.called, false);
  });

  it('redirects to /api with a permission message when Microsoft Graph denies access', async () => {
    sinon.stub(console, 'error');
    sinon.stub(global, 'fetch').resolves({
      ok: false,
      status: 403,
      json: async () => ({ error: { code: 'accessDenied', message: 'Access denied' } }),
    });
    const req = createReq();
    const res = createRes();

    await apiController.getMicrosoftOneDrive(req, res);

    assert.equal(res.render.called, false);
    assert.equal(res.redirect.calledWith('/api'), true);
    assert.match(req.flash.firstCall.args[1].msg, /Missing Microsoft OneDrive access permission/);
  });

  it('redirects to /api with a generic message for other Microsoft Graph errors', async () => {
    sinon.stub(console, 'error');
    sinon.stub(global, 'fetch').resolves({
      ok: false,
      status: 500,
      json: async () => ({ error: { code: 'generalException', message: 'Something went wrong' } }),
    });
    const req = createReq();
    const res = createRes();

    await apiController.getMicrosoftOneDrive(req, res);

    assert.equal(res.render.called, false);
    assert.equal(res.redirect.calledWith('/api'), true);
    assert.match(req.flash.firstCall.args[1].msg, /There was an error while fetching Microsoft OneDrive data/);
  });

  it('compiles the OneDrive view', () => {
    assert.doesNotThrow(() => pug.compileFile(path.join(__dirname, '../views/api/microsoft-onedrive.pug')));
  });

  it('redirects to /api with a generic message when the request fails', async () => {
    sinon.stub(console, 'error');
    sinon.stub(global, 'fetch').rejects(new Error('network down'));
    const req = createReq();
    const res = createRes();

    await apiController.getMicrosoftOneDrive(req, res);

    assert.equal(res.render.called, false);
    assert.equal(res.redirect.calledWith('/api'), true);
    assert.match(req.flash.firstCall.args[1].msg, /There was an error while fetching Microsoft OneDrive data/);
  });
});
