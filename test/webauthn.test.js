/* eslint-disable global-require */
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const sinon = require('sinon');
const { generateRegistrationOptions, generateAuthenticationOptions } = require('@simplewebauthn/server');

process.loadEnvFile(path.join(__dirname, '.env.test'));

describe('WebAuthn Controller', () => {
  let generateRegistrationOptionsStub;
  let verifyRegistrationResponseStub;
  let generateAuthenticationOptionsStub;
  let verifyAuthenticationResponseStub;
  let cryptoRandomBytesStub;
  let userFindOneStub;
  let userSaveStub;
  let originalRequire;

  beforeEach(() => {
    generateRegistrationOptionsStub = sinon.stub();
    verifyRegistrationResponseStub = sinon.stub();
    generateAuthenticationOptionsStub = sinon.stub();
    verifyAuthenticationResponseStub = sinon.stub();
    cryptoRandomBytesStub = sinon.stub(crypto, 'randomBytes');
    userFindOneStub = sinon.stub();
    userSaveStub = sinon.stub().resolves();

    const Module = require('module');
    originalRequire = Module.prototype.require;

    Module.prototype.require = function (id) {
      if (id === '@simplewebauthn/server') {
        return {
          generateRegistrationOptions: generateRegistrationOptionsStub,
          verifyRegistrationResponse: verifyRegistrationResponseStub,
          generateAuthenticationOptions: generateAuthenticationOptionsStub,
          verifyAuthenticationResponse: verifyAuthenticationResponseStub,
        };
      }
      if (id === '../models/User') {
        return { findOne: userFindOneStub };
      }
      return originalRequire.apply(this, arguments);
    };
  });

  afterEach(() => {
    const Module = require('module');
    Module.prototype.require = originalRequire;
    sinon.restore();
  });

  describe('Controller Unit Tests', () => {
    let webauthnController;

    beforeEach(() => {
      delete require.cache[require.resolve('../controllers/webauthn')];
      webauthnController = require('../controllers/webauthn');
    });

    describe('postRegisterStart', () => {
      let req;
      let res;

      beforeEach(() => {
        req = {
          user: {
            emailVerified: true,
            webauthnUserID: null,
            webauthnCredentials: [],
            email: 'test@example.com',
            profile: { name: 'Test User' },
            save: userSaveStub,
          },
          session: {},
          flash: sinon.spy(),
        };
        res = { render: sinon.spy(), redirect: sinon.spy() };
      });

      it('Scenario 1: Generates webauthnUserID when missing', (t, done) => {
        const mockUserID = Buffer.from('mock-user-id-32-bytes-long');
        cryptoRandomBytesStub.returns(mockUserID);
        generateRegistrationOptionsStub.resolves({
          challenge: 'test-challenge-123',
          user: { id: mockUserID },
        });

        webauthnController
          .postRegisterStart(req, res)
          .then(() => {
            assert.equal(cryptoRandomBytesStub.calledOnceWith(32), true);
            assert.equal(req.user.webauthnUserID, mockUserID);
            assert.equal(userSaveStub.calledOnce, true);
            assert.equal(generateRegistrationOptionsStub.calledOnce, true);
            assert.equal(req.session.registerChallenge, 'test-challenge-123');
            assert.equal(res.render.calledOnce, true);
            assert.equal(res.render.firstCall.args[0], 'account/webauthn-register');
            done();
          })
          .catch(done);
      });

      it('Scenario 2: Does not regenerate webauthnUserID if already present', (t, done) => {
        const existingUserID = Buffer.from('existing-user-id-32-bytes');
        req.user.webauthnUserID = existingUserID;
        generateRegistrationOptionsStub.resolves({
          challenge: 'test-challenge-456',
          user: { id: existingUserID },
        });

        webauthnController
          .postRegisterStart(req, res)
          .then(() => {
            assert.equal(cryptoRandomBytesStub.called, false);
            assert.equal(userSaveStub.called, false);
            assert.equal(req.user.webauthnUserID, existingUserID);
            done();
          })
          .catch(done);
      });

      it('Scenario 3: Passes existing credentials to excludeCredentials', (t, done) => {
        const mockUserID = Buffer.from('mock-user-id-32-bytes-long');
        req.user.webauthnUserID = mockUserID;
        const cred1Id = Buffer.from('credential-id-1');
        const cred2Id = Buffer.from('credential-id-2');
        req.user.webauthnCredentials = [
          { credentialId: cred1Id, transports: ['usb', 'nfc'] },
          { credentialId: cred2Id, transports: ['ble'] },
        ];
        generateRegistrationOptionsStub.resolves({
          challenge: 'test-challenge-789',
          user: { id: mockUserID },
        });

        webauthnController
          .postRegisterStart(req, res)
          .then(() => {
            const callArgs = generateRegistrationOptionsStub.firstCall.args[0];
            assert.equal(callArgs.excludeCredentials.length, 2);
            assert.equal(callArgs.excludeCredentials[0].id, cred1Id);
            assert.equal(callArgs.excludeCredentials[1].id, cred2Id);
            done();
          })
          .catch(done);
      });

      it('Scenario 4: Stores challenge and renders registration page', (t, done) => {
        const mockUserID = Buffer.from('mock-user-id-32-bytes-long');
        req.user.webauthnUserID = mockUserID;
        const mockOptions = { challenge: 'test-challenge-123', user: { id: mockUserID } };
        generateRegistrationOptionsStub.resolves(mockOptions);

        webauthnController
          .postRegisterStart(req, res)
          .then(() => {
            assert.equal(req.session.registerChallenge, 'test-challenge-123');
            assert.equal(res.render.calledOnce, true);
            assert.equal(res.render.firstCall.args[0], 'account/webauthn-register');
            done();
          })
          .catch(done);
      });

      it('Scenario 5: Error handling redirects to /account', (t, done) => {
        const mockUserID = Buffer.from('mock-user-id-32-bytes-long');
        req.user.webauthnUserID = mockUserID;
        generateRegistrationOptionsStub.rejects(new Error('WebAuthn error'));

        webauthnController
          .postRegisterStart(req, res)
          .then(() => {
            assert.equal(res.redirect.calledOnce, true);
            assert.equal(res.redirect.firstCall.args[0], '/account');
            assert.equal(req.flash.calledOnce, true);
            assert.equal(req.flash.firstCall.args[0], 'errors');
            assert.ok(req.flash.firstCall.args[1].msg.length > 0);
            done();
          })
          .catch(done);
      });

      it('Scenario 6: Rejects registration start when email is not verified', async () => {
        req.user.emailVerified = false;
        await webauthnController.postRegisterStart(req, res);
        assert.equal(req.user.webauthnCredentials.length, 0);
        assert.equal(res.redirect.calledOnceWith('/account'), true);
        assert.equal(req.session.registerChallenge, undefined);
        assert.equal(generateRegistrationOptionsStub.called, false);
      });
    });

    describe('postRegisterVerify', () => {
      let req;
      let res;

      beforeEach(() => {
        req = {
          body: {},
          user: { emailVerified: true, webauthnCredentials: [], save: userSaveStub },
          session: {},
          flash: sinon.spy(),
        };
        res = { redirect: sinon.spy() };
      });

      it('Scenario 1: Missing credential or challenge', (t, done) => {
        req.session.registerChallenge = 'test-challenge';

        webauthnController
          .postRegisterVerify(req, res)
          .then(() => {
            assert.equal(req.session.registerChallenge, undefined);
            assert.equal(req.flash.calledOnce, true);
            assert.equal(req.flash.firstCall.args[1].msg, 'Registration failed. Please try again.');
            assert.equal(res.redirect.calledOnce, true);
            assert.equal(res.redirect.firstCall.args[0], '/account');
            assert.equal(verifyRegistrationResponseStub.called, false);
            done();
          })
          .catch(done);
      });

      it('Scenario 4: Successful registration', (t, done) => {
        req.body.credential = JSON.stringify({
          id: 'test-credential-id',
          rawId: 'test-raw-id',
          response: {},
        });
        req.session.registerChallenge = 'test-challenge';
        verifyRegistrationResponseStub.resolves({
          verified: true,
          registrationInfo: {
            credential: {
              id: 'test-credential-id',
              publicKey: Buffer.from([0x01, 0x02, 0x03]),
              counter: 5,
              transports: ['usb', 'nfc'],
            },
            credentialDeviceType: 'single-device',
            credentialBackedUp: false,
          },
        });

        webauthnController
          .postRegisterVerify(req, res)
          .then(() => {
            assert.equal(req.user.webauthnCredentials.length, 1);
            assert.equal(Buffer.isBuffer(req.user.webauthnCredentials[0].publicKey), true);
            assert.equal(userSaveStub.calledOnce, true);
            assert.equal(req.flash.calledOnce, true);
            assert.equal(req.flash.firstCall.args[1].msg, 'Biometric login has been enabled successfully.');
            assert.equal(res.redirect.calledOnce, true);
            assert.equal(res.redirect.firstCall.args[0], '/account');
            done();
          })
          .catch(done);
      });

      it('Scenario 5: Rejects duplicate credentialId on same user', (t, done) => {
        const existingCredentialId = Buffer.from('existing-credential-id');
        req.user.webauthnCredentials = [
          {
            credentialId: existingCredentialId,
            publicKey: Buffer.from([0x01, 0x02, 0x03]),
            counter: 5,
            transports: ['usb'],
          },
        ];
        req.body.credential = JSON.stringify({
          id: existingCredentialId.toString('base64url'),
          rawId: existingCredentialId.toString('base64url'),
          response: {},
        });
        req.session.registerChallenge = 'test-challenge';
        verifyRegistrationResponseStub.resolves({
          verified: true,
          registrationInfo: {
            credential: {
              id: existingCredentialId.toString('base64url'),
              publicKey: Buffer.from([0x04, 0x05, 0x06]),
              counter: 10,
              transports: ['nfc'],
            },
            credentialDeviceType: 'single-device',
            credentialBackedUp: false,
          },
        });

        webauthnController
          .postRegisterVerify(req, res)
          .then(() => {
            assert.equal(req.user.webauthnCredentials.length, 1); // Still only 1 credential
            assert.equal(req.flash.calledOnce, true);
            assert.equal(req.flash.firstCall.args[1].msg, 'This passkey is already registered to your account.');
            assert.equal(res.redirect.calledOnce, true);
            assert.equal(res.redirect.firstCall.args[0], '/account');
            assert.equal(userSaveStub.called, false); // Should not save
            done();
          })
          .catch(done);
      });

      it('Scenario 6: Handles Mongo E11000 duplicate key error', (t, done) => {
        req.body.credential = JSON.stringify({
          id: 'test-credential-id',
          rawId: 'test-raw-id',
          response: {},
        });
        req.session.registerChallenge = 'test-challenge';
        verifyRegistrationResponseStub.resolves({
          verified: true,
          registrationInfo: {
            credential: {
              id: 'test-credential-id',
              publicKey: Buffer.from([0x01, 0x02, 0x03]),
              counter: 5,
              transports: ['usb', 'nfc'],
            },
            credentialDeviceType: 'single-device',
            credentialBackedUp: false,
          },
        });
        userSaveStub.rejects({ code: 11000 });

        webauthnController
          .postRegisterVerify(req, res)
          .then(() => {
            assert.equal(req.flash.calledOnce, true);
            assert.equal(req.flash.firstCall.args[1].msg, 'This passkey is already registered to an account.');
            assert.equal(res.redirect.calledOnce, true);
            assert.equal(res.redirect.firstCall.args[0], '/account');
            done();
          })
          .catch(done);
      });

      it('Scenario 7: Rejects registration verify when email is not verified', async () => {
        req.user.emailVerified = false;
        req.body.credential = JSON.stringify({ id: 'x', response: {} });
        req.session.registerChallenge = 'test-challenge';

        await webauthnController.postRegisterVerify(req, res);

        assert.equal(res.redirect.calledOnceWith('/account'), true);
        assert.equal(req.flash.calledOnce, true);
        assert.equal(userSaveStub.called, false);
        assert.equal(verifyRegistrationResponseStub.called, false);
        assert.equal(req.session.registerChallenge, 'test-challenge');
      });
    });

    describe('postLoginStart', () => {
      let req;
      let res;

      beforeEach(() => {
        req = { body: {}, session: {}, flash: sinon.spy() };
        res = { render: sinon.spy(), redirect: sinon.spy() };
      });

      it('Scenario 1: Sets email scoping when enabled', (t, done) => {
        req.body.email = 'test@example.com';
        req.body.useEmailWithBiometrics = true;
        generateAuthenticationOptionsStub.resolves({
          challenge: 'login-challenge-123',
          allowCredentials: [],
          userVerification: 'preferred',
        });

        webauthnController
          .postLoginStart(req, res)
          .then(() => {
            assert.equal(req.session.webauthnLoginEmail, 'test@example.com');
            assert.equal(generateAuthenticationOptionsStub.calledOnce, true);
            assert.equal(userFindOneStub.called, false);
            done();
          })
          .catch(done);
      });

      it('Scenario 2: Generates challenge and renders login page', (t, done) => {
        req.body.useEmailWithBiometrics = false;
        const mockOptions = {
          challenge: 'login-challenge-123',
          allowCredentials: [],
          userVerification: 'preferred',
        };
        generateAuthenticationOptionsStub.resolves(mockOptions);

        webauthnController
          .postLoginStart(req, res)
          .then(() => {
            assert.equal(req.session.loginChallenge, 'login-challenge-123');
            assert.equal(res.render.calledOnce, true);
            assert.equal(res.render.firstCall.args[0], 'account/webauthn-login');
            assert.equal(userFindOneStub.called, false);
            done();
          })
          .catch(done);
      });
    });

    describe('postLoginVerify', () => {
      let req;
      let res;

      beforeEach(() => {
        req = {
          body: {},
          session: {
            loginChallenge: 'test-challenge',
            webauthnLoginEmail: null,
            returnTo: null,
          },
          flash: sinon.spy(),
          logIn: sinon.stub().callsArg(1),
        };
        res = { redirect: sinon.spy() };
      });

      it('Scenario 1: Missing credential or challenge', (t, done) => {
        delete req.body.credential;

        webauthnController
          .postLoginVerify(req, res)
          .then(() => {
            assert.equal(req.session.loginChallenge, undefined);
            assert.equal(req.flash.calledOnce, true);
            assert.equal(req.flash.firstCall.args[1].msg, 'Passkey / Biometric authentication failed - invalid request.');
            assert.equal(res.redirect.calledOnce, true);
            assert.equal(res.redirect.firstCall.args[0], '/login');
            assert.equal(userFindOneStub.called, false);
            assert.equal(verifyAuthenticationResponseStub.called, false);
            done();
          })
          .catch(done);
      });

      it('Scenario 5: Successful login', (t, done) => {
        req.body.credential = JSON.stringify({
          id: 'test-credential-id',
          rawId: 'test-raw-id',
          response: {},
        });
        req.session.loginChallenge = 'test-challenge';
        req.session.returnTo = '/dashboard';
        const mockUser = {
          webauthnCredentials: [
            {
              credentialId: Buffer.from('test-credential-id', 'base64url'),
              publicKey: Buffer.from('test-public-key'),
              counter: 0,
              transports: [],
            },
          ],
          email: 'test@example.com',
          save: userSaveStub,
        };
        userFindOneStub.resolves(mockUser);
        verifyAuthenticationResponseStub.resolves({
          verified: true,
          authenticationInfo: { newCounter: 5 },
        });

        webauthnController
          .postLoginVerify(req, res)
          .then(() => {
            assert.equal(mockUser.webauthnCredentials[0].counter, 5);
            assert.equal(userSaveStub.calledOnce, true);
            assert.equal(req.logIn.calledOnce, true);
            assert.equal(req.flash.calledOnce, true);
            assert.equal(req.flash.firstCall.args[1].msg, 'Success! You are logged in.');
            assert.equal(res.redirect.calledOnce, true);
            assert.equal(res.redirect.firstCall.args[0], '/dashboard');
            done();
          })
          .catch(done);
      });
    });

    describe('postRemove', () => {
      let req;
      let res;

      beforeEach(() => {
        req = {
          user: {
            webauthnCredentials: [
              {
                credentialId: Buffer.from('test-credential-id'),
                publicKey: Buffer.from('test-public-key'),
                counter: 5,
                transports: ['usb'],
              },
            ],
            webauthnUserID: Buffer.from('test-user-id'),
            save: userSaveStub,
          },
          flash: sinon.spy(),
        };
        res = { redirect: sinon.spy() };
      });

      it('Scenario 1: Clears credentials and userID', (t, done) => {
        webauthnController
          .postRemove(req, res)
          .then(() => {
            assert.deepEqual(req.user.webauthnCredentials, []);
            assert.equal(req.user.webauthnUserID, undefined);
            assert.equal(userSaveStub.calledOnce, true);
            assert.equal(res.redirect.calledOnce, true);
            assert.equal(res.redirect.firstCall.args[0], '/account');
            assert.equal(req.flash.calledOnce, true);
            assert.equal(req.flash.firstCall.args[0], 'success');
            assert.ok(req.flash.firstCall.args[1].msg.length > 0);
            done();
          })
          .catch(done);
      });
    });
  });
});

describe('WebAuthn Contract Tests (Real @simplewebauthn/server)', () => {
  describe('Registration Options Generation', () => {
    it('generates valid registration options', async () => {
      const rpID = 'localhost';
      const rpName = 'Test App';
      const userID = Buffer.from('test-user-id-32-bytes-long');
      const userName = 'test@example.com';
      const userDisplayName = 'Test User';

      const options = await generateRegistrationOptions({
        rpID,
        rpName,
        userID,
        userName,
        userDisplayName,
      });

      assert.ok(options !== null && typeof options === 'object' && !Array.isArray(options));
      assert.equal(typeof options.challenge, 'string');
      assert.notEqual(options.challenge.length, 0);
      assert.partialDeepStrictEqual(options.rp, { id: rpID, name: rpName });
      assert.equal(typeof options.user.id, 'string'); // Library converts Buffer to base64url
      assert.equal(options.user.name, userName);
      assert.equal(options.user.displayName, userDisplayName);
      assert.doesNotThrow(() => JSON.stringify(options));
    });

    it('handles excludeCredentials correctly', async () => {
      const credentialId1 = Buffer.from('credential-id-1').toString('base64url');
      const credentialId2 = Buffer.from('credential-id-2').toString('base64url');
      const excludeCredentials = [
        {
          id: credentialId1,
          type: 'public-key',
          transports: ['usb', 'nfc'],
        },
        {
          id: credentialId2,
          type: 'public-key',
          transports: ['ble'],
        },
      ];

      const options = await generateRegistrationOptions({
        rpID: 'localhost',
        rpName: 'Test App',
        userID: Buffer.from('test-user-id-32-bytes-long'),
        userName: 'test@example.com',
        userDisplayName: 'Test User',
        excludeCredentials,
      });

      assert.ok(Array.isArray(options.excludeCredentials));
      assert.equal(options.excludeCredentials.length, 2);
      assert.partialDeepStrictEqual(options.excludeCredentials[0], {
        id: credentialId1,
        type: 'public-key',
        transports: ['usb', 'nfc'],
      });
      assert.partialDeepStrictEqual(options.excludeCredentials[1], {
        id: credentialId2,
        type: 'public-key',
        transports: ['ble'],
      });
      assert.doesNotThrow(() => JSON.stringify(options));
    });
  });

  describe('Authentication Options Generation', () => {
    it('generates valid authentication options', async () => {
      const rpID = 'localhost';
      const allowCredentials = [
        {
          id: 'Y3JlZGVudGlhbC1pZA', // base64url encoded
          type: 'public-key',
          transports: ['usb'],
        },
      ];

      const options = await generateAuthenticationOptions({
        rpID,
        allowCredentials,
      });

      assert.ok(options !== null && typeof options === 'object' && !Array.isArray(options));
      assert.equal(typeof options.challenge, 'string');
      assert.notEqual(options.challenge.length, 0);
      assert.ok(Array.isArray(options.allowCredentials));
      assert.doesNotThrow(() => JSON.stringify(options));
    });

    it('handles empty allowCredentials', async () => {
      const rpID = 'localhost';

      const options = await generateAuthenticationOptions({
        rpID,
        allowCredentials: [],
      });

      assert.ok(Array.isArray(options.allowCredentials));
      assert.equal(options.allowCredentials.length, 0);
      assert.equal(typeof options.challenge, 'string');
      assert.notEqual(options.challenge.length, 0);
      assert.doesNotThrow(() => JSON.stringify(options));
    });
  });
});
