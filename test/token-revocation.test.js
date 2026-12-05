const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sinon = require('sinon');
process.loadEnvFile(path.join(__dirname, '.env.test'));
const { providerRevocationConfig } = require('../config/passport');
const { revokeProviderTokens, revokeAllProviderTokens } = require('../config/token-revocation');

// Inject a set of fake providers into providerRevocationConfig for testing.
// Tests use these exclusively so they don't break when real providers are added/removed.
const testProviders = {
  test_basic: { revokeURL: 'https://test.example.com/revoke/basic', clientId: 'cid', clientSecret: 'csec', authMethod: 'basic' },
  test_body: { revokeURL: 'https://test.example.com/revoke/body', clientId: 'cid', clientSecret: 'csec', authMethod: 'body' },
  test_token_only: { revokeURL: 'https://test.example.com/revoke/token_only', authMethod: 'token_only' },
  test_client_id_only: { revokeURL: 'https://test.example.com/revoke/client_id_only', clientId: 'cid', authMethod: 'client_id_only' },
  test_json_body: { revokeURL: 'https://test.example.com/revoke/json', clientId: 'cid', clientSecret: 'csec', authMethod: 'json_body' },
  test_facebook: { revokeURL: 'https://test.example.com/me/permissions', authMethod: 'facebook' },
  test_github: { revokeURL: 'https://test.example.com/applications/cid/token', clientId: 'cid', clientSecret: 'csec', authMethod: 'github' },
  test_oauth1: { revokeURL: 'https://test.example.com/oauth/invalidate_token', consumerKey: 'ck', consumerSecret: 'cs', authMethod: 'oauth1' },
};

describe('Token Revocation', () => {
  let fetchStub;
  let originalFetch;

  before(() => {
    Object.assign(providerRevocationConfig, testProviders);
  });

  after(() => {
    for (const key of Object.keys(testProviders)) {
      delete providerRevocationConfig[key];
    }
  });

  beforeEach(() => {
    originalFetch = global.fetch;
    fetchStub = sinon.stub();
    global.fetch = fetchStub;
    fetchStub.resolves({ ok: true, status: 200 });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('providerRevocationConfig structure', () => {
    it('every entry should have revokeURL and authMethod', () => {
      for (const [name, config] of Object.entries(providerRevocationConfig)) {
        assert.equal(typeof config.revokeURL, 'string', `${name} missing revokeURL`);
        assert.equal(typeof config.authMethod, 'string', `${name} missing authMethod`);
      }
    });
  });

  describe('revokeProviderTokens', () => {
    it('should be a no-op for providers not in the registry', async () => {
      await revokeProviderTokens('nonexistent_provider', { kind: 'nonexistent_provider', accessToken: 'tok' });
      assert.equal(fetchStub.called, false);
    });

    it('should be a no-op when tokenData is null or undefined', async () => {
      await revokeProviderTokens('test_token_only', null);
      await revokeProviderTokens('test_token_only', undefined);
      assert.equal(fetchStub.called, false);
    });

    it('should revoke only the access token when no refresh token exists', async () => {
      await revokeProviderTokens('test_token_only', { accessToken: 'access-123' });
      assert.equal(fetchStub.calledOnce, true);
      const body = fetchStub.firstCall.args[1].body.toString();
      assert.match(body, /token=access-123/);
    });

    it('should revoke both refresh and access tokens when both exist', async () => {
      await revokeProviderTokens('test_token_only', { accessToken: 'access-1', refreshToken: 'refresh-1' });
      assert.equal(fetchStub.calledTwice, true);
      const firstBody = fetchStub.firstCall.args[1].body.toString();
      const secondBody = fetchStub.secondCall.args[1].body.toString();
      assert.match(firstBody, /token=refresh-1/);
      assert.match(secondBody, /token=access-1/);
    });

    it('should POST to the configured revokeURL', async () => {
      await revokeProviderTokens('test_body', { accessToken: 'tok' });
      const [url, options] = fetchStub.firstCall.args;
      assert.equal(url, 'https://test.example.com/revoke/body');
      assert.equal(options.method, 'POST');
    });

    // --- authMethod variations ---

    it('basic: should use HTTP Basic auth header and not put credentials in body', async () => {
      await revokeProviderTokens('test_basic', { accessToken: 'tok' });
      const [, options] = fetchStub.firstCall.args;
      assert.match(options.headers.Authorization, /^Basic /);
      const body = options.body.toString();
      assert.match(body, /token=tok/);
      assert.match(body, /token_type_hint=access_token/);
      assert.doesNotMatch(body, /client_id/);
    });

    it('body: should include client_id, client_secret, and token_type_hint in form body', async () => {
      await revokeProviderTokens('test_body', { accessToken: 'tok' });
      const body = fetchStub.firstCall.args[1].body.toString();
      assert.match(body, /token=tok/);
      assert.match(body, /client_id=cid/);
      assert.match(body, /client_secret=csec/);
      assert.match(body, /token_type_hint=access_token/);
    });

    it('token_only: should send only the token in form body', async () => {
      await revokeProviderTokens('test_token_only', { accessToken: 'tok' });
      const body = fetchStub.firstCall.args[1].body.toString();
      assert.match(body, /token=tok/);
      assert.doesNotMatch(body, /client_id/);
      assert.doesNotMatch(body, /client_secret/);
    });

    it('client_id_only: should include client_id but not client_secret', async () => {
      await revokeProviderTokens('test_client_id_only', { accessToken: 'tok' });
      const body = fetchStub.firstCall.args[1].body.toString();
      assert.match(body, /token=tok/);
      assert.match(body, /client_id=cid/);
      assert.doesNotMatch(body, /client_secret/);
    });

    it('json_body: should send JSON with token and client credentials', async () => {
      await revokeProviderTokens('test_json_body', { accessToken: 'tok' });
      const [, options] = fetchStub.firstCall.args;
      assert.equal(options.headers['Content-Type'], 'application/json');
      const parsed = JSON.parse(options.body);
      assert.equal(parsed.token, 'tok');
      assert.equal(parsed.client_id, 'cid');
      assert.equal(parsed.client_secret, 'csec');
    });

    it('facebook: should send DELETE with access_token as query param', async () => {
      await revokeProviderTokens('test_facebook', { accessToken: 'tok' });
      const [url, options] = fetchStub.firstCall.args;
      assert.equal(options.method, 'DELETE');
      assert.match(url, /access_token=tok/);
      assert.equal(options.body, undefined);
    });

    it('github: should send DELETE with Basic auth and JSON body containing access_token', async () => {
      await revokeProviderTokens('test_github', { accessToken: 'tok' });
      const [, options] = fetchStub.firstCall.args;
      assert.equal(options.method, 'DELETE');
      assert.match(options.headers.Authorization, /^Basic /);
      assert.equal(options.headers.Accept, 'application/vnd.github+json');
      assert.equal(options.headers['X-GitHub-Api-Version'], '2022-11-28');
      const parsed = JSON.parse(options.body);
      assert.equal(parsed.access_token, 'tok');
    });

    it('oauth1: should send POST with OAuth Authorization header', async () => {
      await revokeProviderTokens('test_oauth1', { accessToken: 'tok', tokenSecret: 'tsec' });
      const [url, options] = fetchStub.firstCall.args;
      assert.equal(url, 'https://test.example.com/oauth/invalidate_token');
      assert.equal(options.method, 'POST');
      assert.match(options.headers.Authorization, /^OAuth /);
      assert.match(options.headers.Authorization, /oauth_consumer_key/);
      assert.match(options.headers.Authorization, /oauth_signature/);
    });

    it('should not throw when server returns a non-200 status', async () => {
      fetchStub.resolves({ ok: false, status: 503 });
      await revokeProviderTokens('test_token_only', { accessToken: 'tok' });
      assert.equal(fetchStub.calledOnce, true);
    });

    it('should not throw on network errors', async () => {
      fetchStub.rejects(new Error('ECONNREFUSED'));
      await revokeProviderTokens('test_token_only', { accessToken: 'tok' });
      assert.equal(fetchStub.calledOnce, true);
    });

    it('should skip revocation when required config fields are missing', async () => {
      providerRevocationConfig.test_misconfigured = { revokeURL: 'https://test.example.com/revoke', authMethod: 'basic' };
      await revokeProviderTokens('test_misconfigured', { accessToken: 'tok' });
      assert.equal(fetchStub.called, false);
      delete providerRevocationConfig.test_misconfigured;
    });

    it('should pass an AbortController signal to fetch', async () => {
      await revokeProviderTokens('test_token_only', { accessToken: 'tok' });
      const [, options] = fetchStub.firstCall.args;
      assert.ok(options.signal instanceof AbortSignal);
    });
  });

  describe('revokeAllProviderTokens', () => {
    it('should be a no-op when tokens is empty, null, or undefined', async () => {
      await revokeAllProviderTokens([]);
      await revokeAllProviderTokens(null);
      await revokeAllProviderTokens(undefined);
      assert.equal(fetchStub.called, false);
    });

    it('should skip providers not in the registry', async () => {
      await revokeAllProviderTokens([{ kind: 'nonexistent', accessToken: 'tok' }]);
      assert.equal(fetchStub.called, false);
    });

    it('should revoke tokens for multiple providers', async () => {
      const tokens = [
        { kind: 'test_token_only', accessToken: 'a' },
        { kind: 'test_body', accessToken: 'b', refreshToken: 'r' },
        { kind: 'nonexistent', accessToken: 'c' },
      ];
      await revokeAllProviderTokens(tokens);
      // test_token_only: 1 (access), test_body: 2 (refresh + access), nonexistent: 0
      assert.equal(fetchStub.callCount, 3);
    });

    it('should continue revoking other providers if one fails', async () => {
      fetchStub.onFirstCall().rejects(new Error('network down'));
      fetchStub.onSecondCall().resolves({ ok: true, status: 200 });
      const tokens = [
        { kind: 'test_token_only', accessToken: 'a' },
        { kind: 'test_client_id_only', accessToken: 'b' },
      ];
      await revokeAllProviderTokens(tokens);
      assert.equal(fetchStub.calledTwice, true);
    });
  });
});
