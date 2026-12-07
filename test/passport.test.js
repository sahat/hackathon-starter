const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sinon = require('sinon');
const refresh = require('passport-oauth2-refresh');
const mongoose = require('mongoose');
const validator = require('validator');
process.loadEnvFile(path.join(__dirname, '.env.test'));
const passportModule = require('../config/passport');
const { isAuthenticated, isAuthorized, _saveOAuth2UserTokens, _handleAuthLogin } = passportModule;
const User = require('../models/User');
// Load passport after config so strategies are registered
const passport = require('passport');

describe('Passport Config', () => {
  // =========================================================================
  // isAuthenticated middleware
  // =========================================================================
  describe('isAuthenticated Middleware', () => {
    let req;
    let res;
    let next;

    beforeEach(() => {
      req = {
        isAuthenticated: sinon.stub(),
        flash: sinon.spy(),
      };
      res = { redirect: sinon.spy() };
      next = sinon.spy();
    });

    afterEach(() => {
      sinon.restore();
    });

    it('should call next() when authenticated', () => {
      req.isAuthenticated.returns(true);
      isAuthenticated(req, res, next);
      assert.equal(next.calledOnce, true);
      assert.equal(res.redirect.called, false);
    });

    it('should set an error flash and redirect /login when not authenticated', () => {
      req.isAuthenticated.returns(false);
      isAuthenticated(req, res, next);
      assert.equal(req.flash.calledWith('errors'), true);
      assert.equal(res.redirect.calledWith('/login'), true);
      assert.equal(next.called, false);
    });
  });

  // =========================================================================
  // serializeUser / deserializeUser
  // =========================================================================
  describe('serializeUser / deserializeUser', () => {
    let findByIdStub;

    beforeEach(() => {
      findByIdStub = sinon.stub(User, 'findById');
    });

    afterEach(() => {
      findByIdStub.restore();
    });

    it('serializeUser stores user.id', (t, done) => {
      const fakeUser = new User({ _id: new mongoose.Types.ObjectId(), email: 'a@b.com' });
      passport.serializeUser(fakeUser, (err, id) => {
        assert.equal(err, null);
        assert.equal(id, fakeUser.id);
        done();
      });
    });

    it('deserializeUser returns user for a valid id', (t, done) => {
      const fakeUser = new User({ _id: new mongoose.Types.ObjectId(), email: 'a@b.com' });
      findByIdStub.resolves(fakeUser);
      passport.deserializeUser(fakeUser.id, (err, user) => {
        assert.equal(err, null);
        assert.equal(user, fakeUser);
        assert.equal(findByIdStub.calledWith(fakeUser.id), true);
        done();
      });
    });

    it('deserializeUser calls done with error when findById rejects', (t, done) => {
      const dbError = new Error('db failure');
      findByIdStub.rejects(dbError);
      passport.deserializeUser('some-id', (err, user) => {
        assert.equal(err, dbError);
        assert.equal(user, undefined);
        done();
      });
    });
  });

  // =========================================================================
  // LocalStrategy
  // =========================================================================
  describe('LocalStrategy (local)', () => {
    let findOneStub;

    beforeEach(() => {
      findOneStub = sinon.stub(User, 'findOne');
    });

    afterEach(() => {
      sinon.restore();
    });

    function invokeLocal(email, password, done) {
      // Use passport's public authenticate API rather than accessing private
      // _strategies internals, which could change across passport versions.
      const req = { body: { email, password }, session: {} };
      passport.authenticate('local', (err, user, info) => {
        done(err, user, info);
      })(req, {}, (err) => done(err));
    }

    it('should return false with message when user not found', (t, done) => {
      findOneStub.resolves(null);
      invokeLocal('missing@example.com', 'pass', (err, user, info) => {
        assert.equal(err, null);
        assert.equal(user, false);
        assert.match(info.msg, /missing@example\.com/);
        done();
      });
    });

    it('should return false when user has no password (OAuth-only account)', (t, done) => {
      const fakeUser = new User({ email: 'oauth@example.com', password: undefined });
      findOneStub.resolves(fakeUser);
      invokeLocal('oauth@example.com', 'whatever', (err, user, info) => {
        assert.equal(err, null);
        assert.equal(user, false);
        assert.match(info.msg, /sign-in provider/);
        done();
      });
    });

    it('should return false with invalid message when password is wrong', (t, done) => {
      const fakeUser = new User({ email: 'user@example.com', password: 'hashedpass' });
      sinon.stub(fakeUser, 'comparePassword').callsFake((_pw, cb) => cb(null, false));
      findOneStub.resolves(fakeUser);
      invokeLocal('user@example.com', 'wrongpass', (err, user, info) => {
        assert.equal(err, null);
        assert.equal(user, false);
        assert.match(info.msg, /Invalid/);
        done();
      });
    });

    it('should return the user when credentials are correct', (t, done) => {
      const fakeUser = new User({ email: 'user@example.com', password: 'correcthash' });
      sinon.stub(fakeUser, 'comparePassword').callsFake((_pw, cb) => cb(null, true));
      findOneStub.resolves(fakeUser);
      invokeLocal('user@example.com', 'correctpass', (err, user) => {
        assert.equal(err, null);
        assert.equal(user, fakeUser);
        done();
      });
    });

    it('should normalize the email to lower-case when looking up user', (t, done) => {
      findOneStub.resolves(null);
      invokeLocal('UPPER@EXAMPLE.COM', 'pass', () => {
        assert.deepEqual(findOneStub.firstCall.args[0], { email: { $eq: 'upper@example.com' } });
        done();
      });
    });

    it('should propagate comparePassword errors through done', (t, done) => {
      const fakeUser = new User({ email: 'user@example.com', password: 'hash' });
      const compareError = new Error('bcrypt failure');
      sinon.stub(fakeUser, 'comparePassword').callsFake((_pw, cb) => cb(compareError));
      findOneStub.resolves(fakeUser);
      invokeLocal('user@example.com', 'pass', (err) => {
        assert.equal(err, compareError);
        done();
      });
    });
  });

  describe('isAuthorized Middleware', () => {
    let req;
    let res;
    let next;
    let refreshStub;

    beforeEach((t, done) => {
      req = {
        path: '/auth/test_provider',
        user: {
          tokens: [],
          markModified: sinon.spy(),
          save: sinon.stub().resolves(),
        },
      };
      res = {
        redirect: sinon.spy(),
      };
      next = sinon.spy();

      refreshStub = sinon.stub(refresh, 'requestNewAccessToken');
      done();
    });

    afterEach((t, done) => {
      refreshStub.restore();
      done();
    });

    it('Scenario 1: should redirect to auth provider to get new tokens when user has never authenticated with the provider', (t, done) => {
      isAuthorized(req, res, next)
        .then(() => {
          assert.equal(res.redirect.calledOnce, true);
          assert.equal(res.redirect.calledWith('/auth/test_provider'), true);
          assert.equal(next.called, false);
          done();
        })
        .catch(done);
    });

    it('Scenario 2: should proceed when access token exists and is not expired', (t, done) => {
      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'valid-token',
        accessTokenExpires: new Date(Date.now() + 1 * 60 * 60 * 1000).toISOString(),
      });

      isAuthorized(req, res, next)
        .then(() => {
          assert.equal(next.calledOnce, true);
          assert.equal(res.redirect.called, false);
          assert.equal(refreshStub.called, false);
          done();
        })
        .catch(done);
    });

    it('Scenario 3: should redirect to auth provider to get new tokens when access token exists but is expired with no refresh token', (t, done) => {
      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'expired-token',
        accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      });

      isAuthorized(req, res, next)
        .then(() => {
          assert.equal(res.redirect.calledOnce, true);
          assert.equal(res.redirect.calledWith('/auth/test_provider'), true);
          assert.equal(next.called, false);
          assert.equal(refreshStub.called, false);
          done();
        })
        .catch(done);
    });

    it('Scenario 4: should handle expired access token with never-expiring refresh token (no expiration value)', (t, done) => {
      const newAccessToken = 'new-access-token';
      refreshStub.callsFake((provider, refreshToken, callback) => {
        callback(null, newAccessToken, null, { expires_in: 3600 });
      });

      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'expired-token',
        refreshToken: 'valid-refresh-token',
        accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      });

      isAuthorized(req, res, next)
        .then(() => {
          assert.equal(refreshStub.calledOnce, true);
          assert.equal(refreshStub.calledWith('test_provider', 'valid-refresh-token'), true);
          assert.equal(req.user.tokens[0].accessToken, newAccessToken);
          assert.equal(req.user.tokens[0].refreshToken, 'valid-refresh-token');
          assert.equal(req.user.markModified.calledWith('tokens'), true);
          assert.equal(req.user.save.calledOnce, true);
          assert.equal(next.calledOnce, true);
          assert.equal(res.redirect.called, false);
          done();
        })
        .catch(done);
    });

    it('Scenario 5: should handle expired access token with non-expired refresh token', (t, done) => {
      const newAccessToken = 'new-access-token';
      refreshStub.callsFake((provider, refreshToken, callback) => {
        callback(null, newAccessToken, null, { expires_in: 3600 });
      });

      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'expired-token',
        refreshToken: 'valid-refresh-token',
        refreshTokenExpires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      });

      isAuthorized(req, res, next)
        .then(() => {
          assert.equal(refreshStub.calledOnce, true);
          assert.equal(next.calledOnce, true);
          assert.equal(res.redirect.called, false);
          done();
        })
        .catch(done);
    });

    it('Scenario 6: should redirect to auth provider to get new tokens when both access and refresh tokens are expired', (t, done) => {
      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'expired-token',
        refreshToken: 'expired-refresh-token',
        refreshTokenExpires: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      });

      isAuthorized(req, res, next)
        .then(() => {
          assert.equal(res.redirect.calledOnce, true);
          assert.equal(res.redirect.calledWith('/auth/test_provider'), true);
          assert.equal(next.called, false);
          assert.equal(refreshStub.called, false);
          done();
        })
        .catch(done);
    });

    it('Scenario 7: should redirect to auth provider to get new tokens when refresh token exists but refresh attempt fails', (t, done) => {
      refreshStub.callsFake((provider, refreshToken, callback) => {
        callback(new Error('Refresh token failed'));
      });

      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'expired-token',
        refreshToken: 'invalid-refresh-token',
        accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      });

      isAuthorized(req, res, next)
        .then(() => {
          assert.equal(refreshStub.calledOnce, true);
          assert.equal(req.user.tokens[0].refreshToken, 'invalid-refresh-token');
          assert.equal(req.user.save.called, false);
          assert.equal(res.redirect.calledOnce, true);
          assert.equal(res.redirect.calledWith('/auth/test_provider'), true);
          assert.equal(next.called, false);
          done();
        })
        .catch(done);
    });

    it('Scenario 8: should store a new refresh token when the refresh response includes one', async () => {
      refreshStub.callsFake((provider, refreshToken, callback) => {
        callback(null, 'new-access-token', 'new-refresh-token', { expires_in: 3600 });
      });
      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'expired-token',
        refreshToken: 'old-refresh-token',
        refreshTokenExpires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      });

      await isAuthorized(req, res, next);
      assert.equal(req.user.tokens[0].accessToken, 'new-access-token');
      assert.equal(req.user.tokens[0].refreshToken, 'new-refresh-token');
      assert.equal(req.user.tokens[0].refreshTokenExpires, undefined);
      assert.equal(next.calledOnce, true);
    });

    it('Scenario 9: should mark refreshed tokens as modified on a user loaded from the database', async () => {
      refreshStub.callsFake((provider, refreshToken, callback) => {
        callback(null, 'new-access-token', null, { expires_in: 3600 });
      });
      const user = User.hydrate({
        _id: new mongoose.Types.ObjectId(),
        email: 'test@example.com',
        tokens: [
          {
            kind: 'test_provider',
            accessToken: 'expired-token',
            refreshToken: 'valid-refresh-token',
            accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
          },
        ],
      });
      const saveStub = sinon.stub(user, 'save').resolves(user);
      req.user = user;

      await isAuthorized(req, res, next);
      assert.equal(saveStub.calledOnce, true);
      assert.equal(user.isModified('tokens'), true);
      assert.equal(user.tokens[0].accessToken, 'new-access-token');
      assert.equal(next.calledOnce, true);
    });

    it('Scenario 10: should drop the refresh token when the provider rejects it', async () => {
      refreshStub.callsFake((provider, refreshToken, callback) => {
        callback({ statusCode: 400, data: '{"error":"invalid_grant"}' });
      });
      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'expired-token',
        refreshToken: 'revoked-refresh-token',
        refreshTokenExpires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      });

      await isAuthorized(req, res, next);
      assert.equal(req.user.tokens[0].refreshToken, undefined);
      assert.equal(req.user.tokens[0].refreshTokenExpires, undefined);
      assert.equal(req.user.markModified.calledWith('tokens'), true);
      assert.equal(req.user.save.calledOnce, true);
      assert.equal(res.redirect.calledWith('/auth/test_provider'), true);
      assert.equal(next.called, false);
    });

    it('Scenario 11: should set the refresh token expiry when the refresh response includes one', async () => {
      refreshStub.callsFake((provider, refreshToken, callback) => {
        callback(null, 'new-access-token', 'new-refresh-token', { expires_in: 3600, x_refresh_token_expires_in: 8640000 });
      });
      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'expired-token',
        refreshToken: 'old-refresh-token',
        refreshTokenExpires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      });

      await isAuthorized(req, res, next);
      const expiresInMs = new Date(req.user.tokens[0].refreshTokenExpires).getTime() - Date.now();
      assert.ok(expiresInMs > 99 * 24 * 60 * 60 * 1000);
      assert.equal(next.calledOnce, true);
    });

    it('Scenario 12: should drop the access token expiry when the refresh response has none', async () => {
      refreshStub.callsFake((provider, refreshToken, callback) => {
        callback(null, 'new-access-token', null, {});
      });
      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'expired-token',
        refreshToken: 'valid-refresh-token',
        accessTokenExpires: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      });

      await isAuthorized(req, res, next);
      assert.equal(req.user.tokens[0].accessToken, 'new-access-token');
      assert.equal(req.user.tokens[0].accessTokenExpires, undefined);
      assert.equal(next.calledOnce, true);
    });
  });

  describe('Google sign-in redirect', () => {
    function getGoogleRedirect(user) {
      return new Promise((resolve, reject) => {
        const req = { query: {}, session: {}, headers: { host: 'localhost:8080' }, url: '/auth/google', connection: {}, user };
        const res = { setHeader: sinon.spy() };
        res.end = () => resolve(new URL(res.setHeader.withArgs('Location').firstCall.args[1]));
        passport.authenticate('google')(req, res, reject);
      });
    }

    it('should ask for offline access without forcing consent for a signed-out user', async () => {
      const location = await getGoogleRedirect(undefined);
      assert.equal(location.searchParams.get('access_type'), 'offline');
      assert.equal(location.searchParams.has('prompt'), false);
    });

    it('should not force consent for a logged-in user with a stored refresh token', async () => {
      const location = await getGoogleRedirect({ tokens: [{ kind: 'google', accessToken: 'a', refreshToken: 'r' }] });
      assert.equal(location.searchParams.get('access_type'), 'offline');
      assert.equal(location.searchParams.has('prompt'), false);
    });

    it('should force consent for a logged-in user without a stored refresh token', async () => {
      const location = await getGoogleRedirect({ tokens: [{ kind: 'google', accessToken: 'a' }] });
      assert.equal(location.searchParams.get('access_type'), 'offline');
      assert.equal(location.searchParams.get('prompt'), 'consent');
    });

    it('should force consent for a logged-in user linking Google for the first time', async () => {
      const location = await getGoogleRedirect({ tokens: [] });
      assert.equal(location.searchParams.get('prompt'), 'consent');
    });
  });

  describe('_saveOAuth2UserTokens Tests:', () => {
    let req;
    let userStub;

    beforeEach((t, done) => {
      const user = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'test@example.com',
        tokens: [],
      });

      user.save = sinon.stub().resolves();
      user.markModified = sinon.spy();

      userStub = sinon.stub(User, 'findById').resolves(user);

      req = {
        user,
      };
      done();
    });

    afterEach((t, done) => {
      userStub.restore();
      done();
    });

    it('Scenario 1: should add new tokens when user has no tokens for provider', (t, done) => {
      const accessToken = 'new-access-token';
      const refreshToken = 'refresh-token';
      const accessTokenExpiration = 3600;
      const refreshTokenExpiration = 8726400;
      const providerName = 'quickbooks';
      const tokenConfig = { quickbooks: 'some-realm-id' };

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName, tokenConfig)
        .then(() => {
          assert.equal(req.user.tokens.length, 1);
          assert.partialDeepStrictEqual(req.user.tokens[0], {
            kind: 'quickbooks',
            accessToken: 'new-access-token',
            refreshToken: 'refresh-token',
          });
          assert.equal(req.user.quickbooks, 'some-realm-id');
          assert.equal(req.user.markModified.calledWith('tokens'), true);
          assert.equal(req.user.save.calledOnce, true);
          done();
        })
        .catch(done);
    });

    it('Scenario 2: should update existing access token for provider', (t, done) => {
      req.user.tokens.push({
        kind: 'google',
        accessToken: 'old-access-token',
        accessTokenExpires: new Date(Date.now() + 1 * 60 * 60 * 1000).toISOString(),
      });

      const accessToken = 'new-access-token';
      const refreshToken = undefined;
      const accessTokenExpiration = 3599;
      const refreshTokenExpiration = null;
      const providerName = 'google';

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName)
        .then(() => {
          assert.equal(req.user.tokens.length, 1);
          assert.equal(req.user.tokens[0].accessToken, 'new-access-token');
          assert.equal(req.user.tokens[0].refreshToken, undefined);
          done();
        })
        .catch(done);
    });

    it('Scenario 3: should handle refresh token when provided', (t, done) => {
      const accessToken = 'access-token';
      const refreshToken = 'refresh-token';
      const accessTokenExpiration = 2592000;
      const refreshTokenExpiration = 31536000;
      const providerName = 'quickbooks';

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName)
        .then(() => {
          assert.equal(req.user.tokens[0].refreshToken, 'refresh-token');
          {
            const expectedRefresh = new Date(Date.now() + refreshTokenExpiration * 1000).toISOString();
            const diffMinutes = Math.abs(new Date(req.user.tokens[0].refreshTokenExpires).getTime() - new Date(expectedRefresh).getTime()) / 60000;
            assert.ok(diffMinutes < 1, `off by ${diffMinutes} minutes`);
          }
          done();
        })
        .catch(done);
    });

    it('Scenario 4: should not remove existing refresh token if one has not been provided and we have an existing refresh token', (t, done) => {
      req.user.tokens.push({
        kind: 'google',
        accessToken: 'old-access-token',
        refreshToken: 'existing-refresh-token',
      });

      const accessToken = 'new-access-token';
      const refreshToken = undefined;
      const accessTokenExpiration = 3599;
      const refreshTokenExpiration = null;
      const providerName = 'google';

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName)
        .then(() => {
          assert.equal(req.user.tokens[0].refreshToken, 'existing-refresh-token');
          done();
        })
        .catch(done);
    });

    it('Scenario 5: should correctly convert expiration times from seconds', (t, done) => {
      const accessToken = 'access-token';
      const refreshToken = 'refresh-token';
      const accessTokenExpiration = 3600;
      const refreshTokenExpiration = 8726400;
      const providerName = 'quickbooks';

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName)
        .then(() => {
          const expectedAccessExpiration = new Date(Date.now() + accessTokenExpiration * 1000).toISOString();
          const expectedRefreshExpiration = new Date(Date.now() + refreshTokenExpiration * 1000).toISOString();
          {
            const diffMinutesA = Math.abs(new Date(req.user.tokens[0].accessTokenExpires).getTime() - new Date(expectedAccessExpiration).getTime()) / 60000;
            const diffMinutesR = Math.abs(new Date(req.user.tokens[0].refreshTokenExpires).getTime() - new Date(expectedRefreshExpiration).getTime()) / 60000;
            assert.ok(diffMinutesA < 1, `off by ${diffMinutesA} minutes`);
            assert.ok(diffMinutesR < 1, `off by ${diffMinutesR} minutes`);
          }
          done();
        })
        .catch(done);
    });

    it('Scenario 6a: should handle access token without expiration', (t, done) => {
      const accessToken = 'access-token';
      const refreshToken = undefined;
      const accessTokenExpiration = null;
      const refreshTokenExpiration = null;
      const providerName = 'test_provider';

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName)
        .then(() => {
          assert.equal(req.user.tokens[0].accessToken, 'access-token');
          assert.equal(req.user.tokens[0].accessTokenExpires, undefined);
          done();
        })
        .catch(done);
    });

    it('Scenario 6b: should handle refresh token without expiration', (t, done) => {
      const accessToken = 'access-token';
      const refreshToken = 'refresh-token';
      const accessTokenExpiration = 3600;
      const refreshTokenExpiration = null;
      const providerName = 'test_provider';

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName)
        .then(() => {
          assert.equal(req.user.tokens[0].refreshToken, 'refresh-token');
          assert.equal(req.user.tokens[0].refreshTokenExpires, undefined);
          assert.notEqual(req.user.tokens[0].accessTokenExpires, undefined);
          done();
        })
        .catch(done);
    });

    it('Scenario 7a: should clear access token expiration when updating with a new access token that has no expiration', (t, done) => {
      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'old-access-token',
        accessTokenExpires: new Date(Date.now() + 1 * 60 * 60 * 1000).toISOString(),
      });

      const accessToken = 'new-access-token';
      const refreshToken = undefined;
      const accessTokenExpiration = null;
      const refreshTokenExpiration = null;
      const providerName = 'test_provider';

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName)
        .then(() => {
          assert.equal(req.user.tokens[0].accessTokenExpires, undefined);
          done();
        })
        .catch(done);
    });

    it('Scenario 7b: should clear refresh token expiration when updating with a new refresh token that has no expiration', (t, done) => {
      req.user.tokens.push({
        kind: 'test_provider',
        accessToken: 'old-access-token',
        refreshToken: 'old-refresh-token',
        accessTokenExpires: new Date(Date.now() + 1 * 60 * 60 * 1000).toISOString(),
        refreshTokenExpires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      });

      const accessToken = 'new-access-token';
      const refreshToken = 'new-refresh-token';
      const accessTokenExpiration = 3600;
      const refreshTokenExpiration = null;
      const providerName = 'test_provider';

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName)
        .then(() => {
          assert.equal(req.user.tokens[0].refreshTokenExpires, undefined);
          assert.notEqual(req.user.tokens[0].accessTokenExpires, undefined);
          done();
        })
        .catch(done);
    });

    it('Scenario 8: should correctly associate provider account ID with token if a provider account ID is provided', (t, done) => {
      const accessToken = 'access-token';
      const refreshToken = 'refresh-token';
      const accessTokenExpiration = 3600;
      const refreshTokenExpiration = 8726400;
      const providerName = 'quickbooks';
      const tokenConfig = { quickbooks: 'some-realm-id' };

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName, tokenConfig)
        .then(() => {
          assert.equal(req.user.tokens[0].kind, 'quickbooks');
          assert.equal(req.user.quickbooks, 'some-realm-id');
          assert.equal(req.user.markModified.calledWith('tokens'), true);
          done();
        })
        .catch(done);
    });

    it('Scenario 9: should correctly save token to the right user', (t, done) => {
      const accessToken = 'access-token';
      const refreshToken = 'refresh-token';
      const accessTokenExpiration = 3600;
      const refreshTokenExpiration = 8726400;
      const providerName = 'quickbooks';
      const tokenConfig = { quickbooks: 'some-realm-id' };

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName, tokenConfig)
        .then(() => {
          assert.equal(userStub.called, false);

          // Verify that the token was saved to the correct user
          assert.partialDeepStrictEqual(req.user.tokens[0], {
            kind: 'quickbooks',
            accessToken: 'access-token',
            refreshToken: 'refresh-token',
          });

          // Verify that the user document was properly marked as modified and saved
          assert.equal(req.user.markModified.calledWith('tokens'), true);
          assert.equal(req.user.save.calledOnce, true);

          done();
        })
        .catch(done);
    });

    it('Scenario 10: should preserve other provider tokens when updating', (t, done) => {
      // Setup existing tokens for different providers
      req.user.tokens = [
        {
          kind: 'facebook',
          accessToken: 'facebook-token',
          accessTokenExpires: new Date(Date.now() + 1 * 60 * 60 * 1000).toISOString(),
        },
        {
          kind: 'github',
          accessToken: 'github-token',
          accessTokenExpires: new Date(Date.now() + 1 * 60 * 60 * 1000).toISOString(),
        },
      ];

      const accessToken = 'new-google-token';
      const refreshToken = 'refresh-token';
      const accessTokenExpiration = 3599;
      const refreshTokenExpiration = null;
      const providerName = 'google';
      const tokenConfig = {};

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName, tokenConfig)
        .then(() => {
          assert.equal(req.user.tokens.length, 3);
          assert.equal(req.user.tokens.find((t) => t.kind === 'facebook').accessToken, 'facebook-token');
          assert.equal(req.user.tokens.find((t) => t.kind === 'github').accessToken, 'github-token');
          assert.equal(req.user.tokens.find((t) => t.kind === 'google').accessToken, 'new-google-token');
          done();
        })
        .catch(done);
    });

    it('Scenario 11: should maintain token data structure consistency', (t, done) => {
      const accessToken = 'access-token';
      const refreshToken = 'refresh-token';
      const accessTokenExpiration = 2592000;
      const refreshTokenExpiration = 31536000;
      const providerName = 'quickbooks';
      const tokenConfig = {};

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName, tokenConfig)
        .then(() => {
          const token = req.user.tokens[0];

          // Check for expected properties
          assert.ok('kind' in token);
          assert.ok('accessToken' in token);
          assert.ok('accessTokenExpires' in token);
          assert.ok('refreshToken' in token);
          assert.ok('refreshTokenExpires' in token);

          // Verify no unexpected properties
          const expectedKeys = ['kind', 'accessToken', 'accessTokenExpires', 'refreshToken', 'refreshTokenExpires'];
          assert.deepEqual(Object.keys(token).sort(), expectedKeys.sort());

          // Verify correct types
          assert.equal(typeof token.kind, 'string');
          assert.equal(typeof token.accessToken, 'string');
          assert.equal(typeof token.refreshToken, 'string');
          assert.equal(!isNaN(Date.parse(token.accessTokenExpires)), true);
          assert.equal(!isNaN(Date.parse(token.refreshTokenExpires)), true);

          done();
        })
        .catch(done);
    });

    it('Scenario 12: should handle new unsaved user (when creating a new user instead of linking a provider to an existing user)', (t, done) => {
      // Create a new user that hasn't been saved to the database yet
      const newUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'newuser@gmail.com',
        google: 'google-id-123',
        tokens: [],
      });
      newUser.save = sinon.stub().resolves();
      newUser.markModified = sinon.spy();

      req.user = newUser;

      const accessToken = 'new-google-token';
      const refreshToken = 'refresh-token';
      const accessTokenExpiration = 3600;
      const refreshTokenExpiration = null;
      const providerName = 'google';
      const tokenConfig = {};

      _saveOAuth2UserTokens(req.user, accessToken, refreshToken, accessTokenExpiration, refreshTokenExpiration, providerName, tokenConfig)
        .then((savedUser) => {
          assert.ok(Array.isArray(savedUser.tokens));
          assert.equal(savedUser.tokens.length, 1);
          assert.partialDeepStrictEqual(savedUser.tokens[0], {
            kind: 'google',
            accessToken: 'new-google-token',
            refreshToken: 'refresh-token',
          });
          assert.equal(!isNaN(Date.parse(savedUser.tokens[0].accessTokenExpires)), true);
          assert.equal(savedUser.markModified.calledWith('tokens'), true);
          assert.equal(savedUser.save.calledOnce, true);
          done();
        })
        .catch(done);
    });
  });

  describe('handleAuthLogin Tests', () => {
    let req;
    let userFindOneStub;
    let userFindByIdStub;
    let validatorStub;
    let UserSaveStub;
    let UserMarkModifiedStub;

    beforeEach((t, done) => {
      req = {
        user: null,
      };

      userFindOneStub = sinon.stub(User, 'findOne');
      userFindByIdStub = sinon.stub(User, 'findById');
      validatorStub = sinon.stub(validator, 'normalizeEmail');

      done();
    });

    afterEach((t, done) => {
      userFindOneStub.restore();
      userFindByIdStub.restore();
      validatorStub.restore();
      if (UserSaveStub && UserSaveStub.restore) {
        UserSaveStub.restore();
        UserSaveStub = null;
      }
      if (UserMarkModifiedStub && UserMarkModifiedStub.restore) {
        UserMarkModifiedStub.restore();
        UserMarkModifiedStub = null;
      }
      done();
    });

    it('Scenario 1: Link flow - successful provider link', (t, done) => {
      const existingUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'existing@example.com',
        google: undefined,
        profile: {
          name: 'Old Name',
          gender: '',
          picture: '',
        },
        tokens: [],
      });
      existingUser.save = sinon.stub().resolves();
      existingUser.markModified = sinon.spy();

      req.user = existingUser;

      const accessToken = 'google-access-token';
      const refreshToken = 'google-refresh-token';
      const params = { expires_in: 3600 };
      const providerProfile = {
        id: 'google-provider-id-123',
        name: 'John Doe',
        gender: 'male',
        picture: 'https://example.com/photo.jpg',
        email: 'john@example.com',
      };

      // No existing user with this provider ID (collision check passes)
      userFindOneStub.resolves(null);
      userFindByIdStub.resolves(existingUser);

      _handleAuthLogin(req, accessToken, refreshToken, 'google', params, providerProfile, true, null, true)
        .then((result) => {
          assert.equal(userFindOneStub.calledOnce, true);
          assert.deepEqual(userFindOneStub.firstCall.args[0], {
            google: { $eq: 'google-provider-id-123' },
          });
          assert.equal(userFindByIdStub.calledOnceWith(existingUser.id), true);
          assert.equal(result.google, 'google-provider-id-123');
          assert.equal(result.profile.name, 'Old Name'); // Fallback keeps existing
          assert.equal(result.profile.gender, 'male'); // Fallback assigns new
          assert.equal(result.profile.picture, 'https://example.com/photo.jpg'); // Fallback assigns new
          assert.equal(existingUser.save.calledTwice, true); // Called by saveOAuth2UserTokens and handleAuthLogin
          assert.equal(result, existingUser);
          done();
        })
        .catch(done);
    });

    it('Scenario 1b: Link flow - re-linking replaces the stored OAuth 1.0a token', async () => {
      const existingUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'existing@example.com',
        tokens: [
          { kind: 'oauth1-provider', accessToken: 'old-token', tokenSecret: 'old-secret' },
          { kind: 'other-provider', accessToken: 'other-token' },
        ],
      });
      existingUser.save = sinon.stub().resolves();
      req.user = existingUser;
      userFindOneStub.resolves(existingUser);
      userFindByIdStub.resolves(existingUser);

      const result = await _handleAuthLogin(req, 'new-token', null, 'oauth1-provider', {}, { id: 'provider-user-id' }, true, 'new-secret', false);
      assert.equal(result, existingUser);
      assert.equal(existingUser.save.calledOnce, true);
      assert.deepEqual(
        result.tokens.filter((token) => token.kind === 'oauth1-provider'),
        [{ kind: 'oauth1-provider', accessToken: 'new-token', tokenSecret: 'new-secret' }],
      );
      assert.equal(result.tokens.find((token) => token.kind === 'other-provider').accessToken, 'other-token');
    });

    it('Scenario 2: Link flow - provider collision', (t, done) => {
      const currentUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'current@example.com',
        google: undefined,
        tokens: [],
      });
      currentUser.save = sinon.stub().resolves();

      const otherUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'other@example.com',
        google: 'google-provider-id-123',
        tokens: [],
      });

      req.user = currentUser;

      const accessToken = 'google-access-token';
      const refreshToken = 'google-refresh-token';
      const params = { expires_in: 3600 };
      const providerProfile = {
        id: 'google-provider-id-123',
        name: 'John Doe',
        gender: 'male',
        picture: 'https://example.com/photo.jpg',
        email: 'john@example.com',
      };

      // Another user already has this provider ID
      userFindOneStub.resolves(otherUser);

      _handleAuthLogin(req, accessToken, refreshToken, 'google', params, providerProfile, true, null, true)
        .then(() => {
          done(new Error('Expected function to throw PROVIDER_COLLISION error'));
        })
        .catch((err) => {
          assert.equal(err.message, 'PROVIDER_COLLISION');
          assert.equal(userFindOneStub.calledOnce, true);
          assert.equal(userFindByIdStub.called, false);
          assert.equal(currentUser.save.called, false);
          done();
        })
        .catch(done);
    });

    it('Scenario 3: Login flow - returning user stores the new OAuth 2.0 tokens', async () => {
      const existingUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'existing@example.com',
        tokens: [{ kind: 'oauth2-provider', accessToken: 'old-access-token', accessTokenExpires: new Date(Date.now() - 60 * 60 * 1000).toISOString(), refreshToken: 'old-refresh-token' }],
      });
      existingUser.save = sinon.stub().resolves();
      existingUser.markModified = sinon.spy();
      userFindOneStub.resolves(existingUser);

      const result = await _handleAuthLogin(req, 'new-access-token', 'new-refresh-token', 'oauth2-provider', { expires_in: 3600 }, { id: 'provider-user-id' }, false, null, true, {}, 86400);
      assert.deepEqual(userFindOneStub.firstCall.args[0], { 'oauth2-provider': { $eq: 'provider-user-id' } });
      assert.equal(userFindByIdStub.called, false);
      assert.equal(result, existingUser);
      assert.equal(existingUser.save.calledOnce, true);
      const tokens = result.tokens.filter((token) => token.kind === 'oauth2-provider');
      assert.equal(tokens.length, 1);
      assert.equal(tokens[0].accessToken, 'new-access-token');
      assert.equal(tokens[0].refreshToken, 'new-refresh-token');
      assert.ok(new Date(tokens[0].accessTokenExpires).getTime() > Date.now());
      assert.ok(new Date(tokens[0].refreshTokenExpires).getTime() > Date.now() + 60 * 60 * 1000);
      assert.equal(req.user, null);
    });

    it('Scenario 3b: Login flow - returning user keeps the stored refresh token when none is returned', async () => {
      const existingUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'existing@example.com',
        tokens: [{ kind: 'oauth2-provider', accessToken: 'old-access-token', refreshToken: 'old-refresh-token' }],
      });
      existingUser.save = sinon.stub().resolves();
      existingUser.markModified = sinon.spy();
      userFindOneStub.resolves(existingUser);

      const result = await _handleAuthLogin(req, 'new-access-token', undefined, 'oauth2-provider', { expires_in: 3600 }, { id: 'provider-user-id' }, false, null, true);
      const token = result.tokens.find((t) => t.kind === 'oauth2-provider');
      assert.equal(token.accessToken, 'new-access-token');
      assert.equal(token.refreshToken, 'old-refresh-token');
    });

    it('Scenario 3c: Login flow - returning user replaces the stored OAuth 1.0a token', async () => {
      const existingUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'existing@example.com',
        tokens: [
          { kind: 'oauth1-provider', accessToken: 'old-token', tokenSecret: 'old-secret' },
          { kind: 'other-provider', accessToken: 'other-token' },
        ],
      });
      existingUser.save = sinon.stub().resolves();
      userFindOneStub.resolves(existingUser);

      const result = await _handleAuthLogin(req, 'new-token', null, 'oauth1-provider', {}, { id: 'provider-user-id' }, false, 'new-secret', false);
      assert.equal(result, existingUser);
      assert.equal(existingUser.save.calledOnce, true);
      assert.equal(userFindByIdStub.called, false);
      assert.deepEqual(
        result.tokens.filter((token) => token.kind === 'oauth1-provider'),
        [{ kind: 'oauth1-provider', accessToken: 'new-token', tokenSecret: 'new-secret' }],
      );
      assert.equal(result.tokens.find((token) => token.kind === 'other-provider').accessToken, 'other-token');
      assert.equal(req.user, null);
    });

    it('Scenario 3d: Login flow - returning user sign-in fails when the OAuth 2.0 token save fails', async () => {
      const existingUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'existing@example.com',
        tokens: [{ kind: 'oauth2-provider', accessToken: 'old-access-token' }],
      });
      existingUser.save = sinon.stub().rejects(new Error('save failed'));
      existingUser.markModified = sinon.spy();
      userFindOneStub.resolves(existingUser);

      await assert.rejects(_handleAuthLogin(req, 'new-access-token', null, 'oauth2-provider', { expires_in: 3600 }, { id: 'provider-user-id' }, false, null, true), /save failed/);
      assert.equal(req.user, null);
    });

    it('Scenario 3e: Login flow - returning user sign-in fails when the OAuth 1.0a token save fails', async () => {
      const existingUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'existing@example.com',
        tokens: [{ kind: 'oauth1-provider', accessToken: 'old-token', tokenSecret: 'old-secret' }],
      });
      existingUser.save = sinon.stub().rejects(new Error('save failed'));
      userFindOneStub.resolves(existingUser);

      await assert.rejects(_handleAuthLogin(req, 'new-token', null, 'oauth1-provider', {}, { id: 'provider-user-id' }, false, 'new-secret', false), /save failed/);
      assert.equal(req.user, null);
    });

    it('Scenario 4: Login flow - email collision', (t, done) => {
      // No logged-in user (login flow)
      req.user = null;

      const existingEmailUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'john@example.com',
        google: undefined,
        tokens: [],
      });

      const accessToken = 'google-access-token';
      const refreshToken = 'google-refresh-token';
      const params = { expires_in: 3600 };
      const providerProfile = {
        id: 'google-provider-id-123',
        name: 'John Doe',
        gender: 'male',
        picture: 'https://example.com/photo.jpg',
        email: 'john@example.com',
      };

      // First call: no user found by provider ID
      // Second call: user found by email
      userFindOneStub.onFirstCall().resolves(null);
      userFindOneStub.onSecondCall().resolves(existingEmailUser);

      validatorStub.returns('john@example.com');

      _handleAuthLogin(req, accessToken, refreshToken, 'google', params, providerProfile, false, null, true)
        .then(() => {
          done(new Error('Expected function to throw EMAIL_COLLISION error'));
        })
        .catch((err) => {
          assert.equal(err.message, 'EMAIL_COLLISION');
          assert.equal(userFindOneStub.calledTwice, true);
          assert.deepEqual(userFindOneStub.firstCall.args[0], {
            google: { $eq: 'google-provider-id-123' },
          });
          assert.deepEqual(userFindOneStub.secondCall.args[0], {
            email: { $eq: 'john@example.com' },
          });
          assert.equal(validatorStub.calledOnce, true);
          assert.equal(validatorStub.firstCall.args[0], 'john@example.com');
          assert.deepEqual(validatorStub.firstCall.args[1], { gmail_remove_dots: false });
          assert.equal(userFindByIdStub.called, false);
          done();
        })
        .catch(done);
    });

    it('Scenario 5: Login flow - new user creation', (t, done) => {
      // No logged-in user (login flow)
      req.user = null;

      const accessToken = 'google-access-token';
      const refreshToken = 'google-refresh-token';
      const params = { expires_in: 3600 };
      const providerProfile = {
        id: 'google-provider-id-456',
        name: 'Jane Smith',
        gender: 'female',
        picture: 'https://example.com/jane.jpg',
        email: 'jane@example.com',
      };

      // No user found by provider ID, no user found by email
      userFindOneStub.resolves(null);
      validatorStub.returns('jane@example.com');

      // Stub User.prototype.save and markModified
      UserSaveStub = sinon.stub(User.prototype, 'save').resolves();
      UserMarkModifiedStub = sinon.stub(User.prototype, 'markModified');

      _handleAuthLogin(req, accessToken, refreshToken, 'google', params, providerProfile, false, null, true)
        .then((result) => {
          assert.equal(userFindOneStub.calledTwice, true);
          assert.deepEqual(userFindOneStub.firstCall.args[0], {
            google: { $eq: 'google-provider-id-456' },
          });
          assert.deepEqual(userFindOneStub.secondCall.args[0], {
            email: { $eq: 'jane@example.com' },
          });
          assert.equal(validatorStub.calledOnce, true);
          assert.equal(userFindByIdStub.called, false);
          assert.ok(req.user instanceof User);
          assert.equal(req.user.email, 'jane@example.com');
          assert.equal(req.user.google, 'google-provider-id-456');
          assert.equal(req.user.profile.name, 'Jane Smith');
          assert.equal(req.user.profile.gender, 'female');
          assert.equal(req.user.profile.picture, 'https://example.com/jane.jpg');
          assert.equal(UserSaveStub.calledTwice, true); // Called by saveOAuth2UserTokens and handleAuthLogin
          assert.equal(result, req.user);
          done();
        })
        .catch(done);
    });

    it('Scenario 6: Email normalization', (t, done) => {
      // No logged-in user (login flow)
      req.user = null;

      const accessToken = 'google-access-token';
      const refreshToken = 'google-refresh-token';
      const params = { expires_in: 3600 };
      const providerProfile = {
        id: 'google-provider-id-789',
        name: 'Bob Johnson',
        gender: 'male',
        picture: 'https://example.com/bob.jpg',
        email: 'Bob.Johnson+test@Gmail.com',
      };

      // No user found by provider ID, no user found by normalized email
      userFindOneStub.resolves(null);
      validatorStub.returns('bob.johnson+test@gmail.com');

      UserSaveStub = sinon.stub(User.prototype, 'save').resolves();
      UserMarkModifiedStub = sinon.stub(User.prototype, 'markModified');

      _handleAuthLogin(req, accessToken, refreshToken, 'google', params, providerProfile, false, null, true)
        .then((result) => {
          assert.equal(validatorStub.calledOnce, true);
          assert.equal(validatorStub.firstCall.args[0], 'Bob.Johnson+test@Gmail.com');
          assert.deepEqual(validatorStub.firstCall.args[1], { gmail_remove_dots: false });
          assert.equal(userFindOneStub.calledTwice, true);
          assert.deepEqual(userFindOneStub.secondCall.args[0], {
            email: { $eq: 'bob.johnson+test@gmail.com' },
          });
          assert.equal(userFindByIdStub.called, false);
          assert.equal(req.user.email, 'bob.johnson+test@gmail.com');
          assert.equal(result, req.user);
          done();
        })
        .catch(done);
    });

    it('Scenario 7: providerProfile.email undefined AND sessionAlreadyLoggedIn = false (should throw EMAIL_REQUIRED)', (t, done) => {
      // No logged-in user (login flow)
      req.user = null;

      const accessToken = 'google-access-token';
      const refreshToken = 'google-refresh-token';
      const params = { expires_in: 3600 };
      const providerProfile = {
        id: 'google-provider-id-999',
        name: 'No Email User',
        gender: 'male',
        picture: 'https://example.com/nomail.jpg',
        email: undefined,
      };

      // No user found by provider ID
      userFindOneStub.resolves(null);
      // Don't stub validator - let it naturally return undefined for undefined input

      _handleAuthLogin(req, accessToken, refreshToken, 'google', params, providerProfile, false, null, true)
        .then(() => {
          done(new Error('Expected EMAIL_REQUIRED error to be thrown'));
        })
        .catch((err) => {
          assert.equal(err.message, 'EMAIL_REQUIRED');
          assert.equal(userFindOneStub.calledOnce, true);
          done();
        });
    });

    it('Scenario 8: providerProfile.email undefined AND sessionAlreadyLoggedIn = true (should succeed)', (t, done) => {
      const existingUser = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'existing@example.com',
        google: undefined,
        profile: {
          name: '', // Empty name so it will be replaced
          gender: '',
          picture: '',
        },
        tokens: [],
      });
      existingUser.save = sinon.stub().resolves();
      existingUser.markModified = sinon.spy();

      req.user = existingUser;

      const accessToken = 'google-access-token';
      const refreshToken = 'google-refresh-token';
      const params = { expires_in: 3600 };
      const providerProfile = {
        id: 'google-provider-id-888',
        name: 'User With No Email',
        picture: 'https://example.com/user.jpg',
        email: undefined,
      };

      // No collision with existing user
      userFindOneStub.resolves(null);
      userFindByIdStub.resolves(existingUser);

      UserSaveStub = sinon.stub(User.prototype, 'save').resolves();
      UserMarkModifiedStub = sinon.stub(User.prototype, 'markModified');

      _handleAuthLogin(req, accessToken, refreshToken, 'google', params, providerProfile, true, null, true)
        .then((result) => {
          assert.equal(userFindOneStub.calledOnce, true);
          assert.equal(result.google, 'google-provider-id-888');
          // Profile name should be updated (empty || User With No Email = User With No Email)
          assert.equal(result.profile.name, 'User With No Email');
          // Save should be called at least once
          const totalSaveCalls = UserSaveStub.callCount + existingUser.save.callCount;
          assert.ok(totalSaveCalls >= 1);
          done();
        })
        .catch(done);
    });

    it('Scenario 9: Link flow - legacy upgrade (no pictures map)', async () => {
      const user = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'legacy@example.com',
        profile: {
          picture: 'old-picture',
        },
        tokens: [],
      });
      user.save = sinon.stub().resolves();
      req.user = user;
      userFindOneStub.resolves(null);
      userFindByIdStub.resolves(user);
      const providerProfile = {
        id: 'facebook-id',
        picture: 'https://facebook/pic.jpg',
      };
      const result = await _handleAuthLogin(req, 'token', null, 'facebook', {}, providerProfile, true, null, true);
      assert.ok(result.profile.pictures instanceof Map);
      assert.equal(result.profile.pictures.get('facebook'), 'https://facebook/pic.jpg');
      assert.equal(result.profile.picture, 'https://facebook/pic.jpg');
      assert.equal(result.profile.pictureSource, 'facebook');
    });

    it('Scenario 10: Link flow - legacy upgrade (missing pictureSource)', async () => {
      const user = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'legacy@example.com',
        profile: {
          picture: 'old-picture',
          pictures: new Map([['google', 'google-pic']]),
        },
        tokens: [],
      });
      user.save = sinon.stub().resolves();
      req.user = user;
      userFindOneStub.resolves(null);
      userFindByIdStub.resolves(user);
      const providerProfile = {
        id: 'facebook-id',
        picture: 'https://facebook/pic.jpg',
      };
      const result = await _handleAuthLogin(req, 'token', null, 'facebook', {}, providerProfile, true, null, true);
      assert.equal(result.profile.pictureSource, 'facebook');
      assert.equal(result.profile.pictures.get('facebook'), 'https://facebook/pic.jpg');
    });

    it('Scenario 11: Link flow - gravatar upgraded to provider', async () => {
      const user = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'user@example.com',
        profile: {
          picture: 'gravatar-url',
          pictureSource: 'gravatar',
          pictures: new Map([['gravatar', 'gravatar-url']]),
        },
        tokens: [],
      });
      user.save = sinon.stub().resolves();
      req.user = user;
      userFindOneStub.resolves(null);
      userFindByIdStub.resolves(user);
      const providerProfile = {
        id: 'github-id',
        picture: 'https://github/pic.jpg',
      };
      const result = await _handleAuthLogin(req, 'token', null, 'github', {}, providerProfile, true, null, true);
      assert.equal(result.profile.picture, 'https://github/pic.jpg');
      assert.equal(result.profile.pictureSource, 'github');
      assert.equal(result.profile.pictures.get('github'), 'https://github/pic.jpg');
    });

    it('Scenario 12: Link flow - preserve non-gravatar primary picture', async () => {
      const user = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'user@example.com',
        profile: {
          picture: 'google-pic',
          pictureSource: 'google',
          pictures: new Map([['google', 'google-pic']]),
        },
        tokens: [],
      });
      user.save = sinon.stub().resolves();
      req.user = user;
      userFindOneStub.resolves(null);
      userFindByIdStub.resolves(user);
      const providerProfile = {
        id: 'facebook-id',
        picture: 'https://facebook/pic.jpg',
      };
      const result = await _handleAuthLogin(req, 'token', null, 'facebook', {}, providerProfile, true, null, true);
      assert.equal(result.profile.picture, 'google-pic');
      assert.equal(result.profile.pictureSource, 'google');
      assert.equal(result.profile.pictures.get('facebook'), 'https://facebook/pic.jpg');
    });

    it('Scenario 13: Link flow - relink same provider updates picture entry', async () => {
      const user = new User({
        _id: new mongoose.Types.ObjectId(),
        email: 'user@example.com',
        profile: {
          picture: 'gravatar-url',
          pictureSource: 'gravatar',
          pictures: new Map([['google', 'old-google-pic']]),
        },
        tokens: [],
      });
      user.save = sinon.stub().resolves();
      req.user = user;
      userFindOneStub.resolves(null);
      userFindByIdStub.resolves(user);
      const providerProfile = {
        id: 'google-id',
        picture: 'new-google-pic',
      };
      const result = await _handleAuthLogin(req, 'token', null, 'google', {}, providerProfile, true, null, true);
      assert.equal(result.profile.pictures.get('google'), 'new-google-pic');
      assert.equal(result.profile.picture, 'new-google-pic');
      assert.equal(result.profile.pictureSource, 'google');
    });
  });
});
