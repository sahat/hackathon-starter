const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const sinon = require('sinon');
const bcrypt = require('@node-rs/bcrypt');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const User = require('../models/User');

describe('User Model', () => {
  let mongoServer;

  before(async () => {
    // Close any existing connections
    await mongoose.disconnect();

    // Create new mongo instance
    mongoServer = await MongoMemoryServer.create();
    const mongoUri = mongoServer.getUri();

    // Configure mongoose to not wait for other connections
    const mongooseOpts = {
      autoIndex: false,
      connectTimeoutMS: 10000,
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 20000,
    };

    await mongoose.connect(mongoUri, mongooseOpts);
  });

  beforeEach(async () => {
    // Drop the entire database between tests
    if (mongoose.connection.db) {
      await mongoose.connection.db.dropDatabase();
    }
    await User.createIndexes();
  });

  afterEach(() => {
    sinon.restore();
  });

  after(async () => {
    if (mongoose.connection) {
      await mongoose.connection.close();
    }
    if (mongoServer) {
      await mongoServer.stop();
    }
  });

  it('should create a new user', (t, done) => {
    const UserMock = sinon.mock(new User({ email: 'test@gmail.com', password: 'root' }));
    const user = UserMock.object;

    UserMock.expects('save').yields(null);

    user.save((err) => {
      UserMock.verify();
      UserMock.restore();
      assert.equal(err, null);
      done();
    });
  });

  it('should return error if user is not created', (t, done) => {
    const UserMock = sinon.mock(new User({ email: 'test@gmail.com', password: 'root' }));
    const user = UserMock.object;
    const expectedError = {
      name: 'ValidationError',
    };

    UserMock.expects('save').yields(expectedError);

    user.save((err, result) => {
      UserMock.verify();
      UserMock.restore();
      assert.equal(err.name, 'ValidationError');
      assert.equal(result, undefined);
      done();
    });
  });

  it('should not create a user with the unique email', (t, done) => {
    const UserMock = sinon.mock(User({ email: 'test@gmail.com', password: 'root' }));
    const user = UserMock.object;
    const expectedError = {
      name: 'MongoError',
      code: 11000,
    };

    UserMock.expects('save').yields(expectedError);

    user.save((err, result) => {
      UserMock.verify();
      UserMock.restore();
      assert.equal(err.name, 'MongoError');
      assert.equal(err.code, 11000);
      assert.equal(result, undefined);
      done();
    });
  });

  it('should find user by email', (t, done) => {
    const userMock = sinon.mock(User);
    const expectedUser = {
      _id: '5700a128bd97c1341d8fb365',
      email: 'test@gmail.com',
    };

    userMock.expects('findOne').withArgs({ email: 'test@gmail.com' }).yields(null, expectedUser);

    User.findOne({ email: 'test@gmail.com' }, (err, result) => {
      userMock.verify();
      userMock.restore();
      assert.equal(result.email, 'test@gmail.com');
      done();
    });
  });

  it('should remove user by email', (t, done) => {
    const userMock = sinon.mock(User);
    const expectedResult = {
      nRemoved: 1,
    };

    userMock.expects('deleteOne').withArgs({ email: 'test@gmail.com' }).yields(null, expectedResult);

    User.deleteOne({ email: 'test@gmail.com' }, (err, result) => {
      userMock.verify();
      userMock.restore();
      assert.equal(err, null);
      assert.equal(result.nRemoved, 1);
      done();
    });
  });

  it('should check password', async () => {
    const UserMock = sinon.mock(
      new User({
        email: 'test@gmail.com',
        password: '$2y$10$ux4O8y0CCilFQ5JS66namekb9Hbr1AN7kwEDn2ej6e6AYw3BPqAVa',
      }),
    );

    const user = UserMock.object;
    const comparePasscbSpy = sinon.spy();
    await user.comparePassword('root1234', comparePasscbSpy);
    assert.equal(comparePasscbSpy.calledOnceWithExactly(null, true), true);
  });

  it('should generate gravatar without email and size', () => {
    const UserMock = sinon.mock(new User({}));
    const user = UserMock.object;

    const gravatar = user.gravatar();
    const { host } = new URL(gravatar);
    assert.equal(host, 'gravatar.com');
  });

  it('should generate gravatar with size', () => {
    const UserMock = sinon.mock(new User({}));
    const user = UserMock.object;
    const size = 300;

    const gravatar = user.gravatar(size);
    assert.equal(gravatar.includes(`s=${size}`), true);
  });

  it('should generate gravatar with email', () => {
    const UserMock = sinon.mock(new User({ email: 'test@gmail.com' }));
    const user = UserMock.object;
    const sha256 = '87924606b4131a8aceeeae8868531fbb9712aaa07a5d3a756b26ce0f5d6ca674';

    const gravatar = user.gravatar();
    assert.equal(gravatar.includes(sha256), true);
  });

  it('should define webauthnUserID as a Buffer in the schema', () => {
    const path = User.schema.paths.webauthnUserID;
    assert.ok(path != null);
    assert.equal(path.instance, 'Buffer');
  });

  it('should persist webauthnUserID across save and reload', async () => {
    const user = await User.create({
      email: 'webauthn@test.com',
      password: 'password123',
    });

    const webauthnUserID = crypto.randomBytes(32);
    user.webauthnUserID = webauthnUserID;
    await user.save();

    const reloaded = await User.findById(user._id);

    assert.ok(reloaded.webauthnUserID != null);
    assert.equal(Buffer.isBuffer(reloaded.webauthnUserID), true);
    assert.equal(reloaded.webauthnUserID.equals(webauthnUserID), true);
  });

  it('should enforce global uniqueness of webauthn credentialId', async () => {
    const credentialId = Buffer.from('duplicate-credential-id');

    await User.create({
      email: 'user1@test.com',
      password: 'password',
      webauthnCredentials: [{ credentialId, publicKey: Buffer.from([1]), counter: 0 }],
    });

    try {
      await User.create({
        email: 'user2@test.com',
        password: 'password',
        webauthnCredentials: [{ credentialId, publicKey: Buffer.from([2]), counter: 0 }],
      });
      throw new Error('Expected duplicate key error');
    } catch (err) {
      assert.equal(err.code, 11000);
    }
  });

  it('should persist webauthn publicKey as binary without corruption', async () => {
    const publicKey = crypto.randomBytes(65);

    const user = await User.create({
      email: 'binary@test.com',
      password: 'password',
      webauthnCredentials: [
        {
          credentialId: crypto.randomBytes(32),
          publicKey,
          counter: 0,
        },
      ],
    });

    const reloaded = await User.findById(user._id);
    const storedKey = reloaded.webauthnCredentials[0].publicKey;

    assert.equal(Buffer.isBuffer(storedKey), true);
    assert.equal(storedKey.equals(publicKey), true);
  });

  it('should not regenerate webauthnUserID once set', async () => {
    const user = await User.create({
      email: 'stable@test.com',
      password: 'password',
      webauthnUserID: crypto.randomBytes(32),
    });

    const original = user.webauthnUserID;
    await user.save();

    const reloaded = await User.findById(user._id);
    assert.equal(reloaded.webauthnUserID.equals(original), true);
  });

  describe('Token Verification', () => {
    it('should verify valid token and IP hash before expiration', () => {
      const token = 'testtoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          emailVerificationToken: token,
          emailVerificationIpHash: User.hashIP(ip),
          emailVerificationExpires: Date.now() + 3600000, // 1 hour in the future
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'emailVerification');
      assert.equal(isValid, true);
    });

    it('should reject expired token', () => {
      const token = 'testtoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          emailVerificationToken: token,
          emailVerificationIpHash: User.hashIP(ip),
          emailVerificationExpires: Date.now() - 3600000, // 1 hour in the past
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'emailVerification');
      assert.equal(isValid, false);
    });

    it('should reject invalid token', () => {
      const token = 'testtoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          emailVerificationToken: 'differenttoken',
          emailVerificationIpHash: User.hashIP(ip),
          emailVerificationExpires: Date.now() + 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'emailVerification');
      assert.equal(isValid, false);
    });

    it('should reject invalid IP', () => {
      const token = 'testtoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          emailVerificationToken: token,
          emailVerificationIpHash: User.hashIP('192.168.1.1'),
          emailVerificationExpires: Date.now() + 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'emailVerification');
      assert.equal(isValid, false);
    });

    it('should handle missing token fields', () => {
      const token = 'testtoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(new User({}));
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'emailVerification');
      assert.equal(isValid, false);
    });
  });
  describe('Password Reset Token Verification', () => {
    it('should verify valid password reset token and IP hash before expiration', () => {
      const token = 'resettoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          passwordResetToken: token,
          passwordResetIpHash: User.hashIP(ip),
          passwordResetExpires: Date.now() + 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'passwordReset');
      assert.equal(isValid, true);
    });

    it('should reject expired password reset token', () => {
      const token = 'resettoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          passwordResetToken: token,
          passwordResetIpHash: User.hashIP(ip),
          passwordResetExpires: Date.now() - 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'passwordReset');
      assert.equal(isValid, false);
    });

    it('should reject invalid password reset token', () => {
      const token = 'resettoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          passwordResetToken: 'differenttoken',
          passwordResetIpHash: User.hashIP(ip),
          passwordResetExpires: Date.now() + 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'passwordReset');
      assert.equal(isValid, false);
    });

    it('should reject invalid IP for password reset', () => {
      const token = 'resettoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          passwordResetToken: token,
          passwordResetIpHash: User.hashIP('192.168.1.1'),
          passwordResetExpires: Date.now() + 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'passwordReset');
      assert.equal(isValid, false);
    });
  });

  describe('Login Token Verification', () => {
    it('should verify valid login token and IP hash before expiration', () => {
      const token = 'logintoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          loginToken: token,
          loginIpHash: User.hashIP(ip),
          loginExpires: Date.now() + 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'login');
      assert.equal(isValid, true);
    });

    it('should reject expired login token', () => {
      const token = 'logintoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          loginToken: token,
          loginIpHash: User.hashIP(ip),
          loginExpires: Date.now() - 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'login');
      assert.equal(isValid, false);
    });

    it('should reject invalid login token', () => {
      const token = 'logintoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          loginToken: 'differenttoken',
          loginIpHash: User.hashIP(ip),
          loginExpires: Date.now() + 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'login');
      assert.equal(isValid, false);
    });

    it('should reject invalid IP for login', () => {
      const token = 'logintoken123';
      const ip = '127.0.0.1';
      const UserMock = sinon.mock(
        new User({
          loginToken: token,
          loginIpHash: User.hashIP('192.168.1.1'),
          loginExpires: Date.now() + 3600000,
        }),
      );
      const user = UserMock.object;

      const isValid = user.verifyTokenAndIp(token, ip, 'login');
      assert.equal(isValid, false);
    });
  });

  describe('Single-use token consumption', () => {
    const ip = '127.0.0.1';

    it('consumeToken clears a passwordReset token on success and returns true', () => {
      const token = 'a'.repeat(64);
      const user = new User({
        passwordResetToken: token,
        passwordResetIpHash: User.hashIP(ip),
        passwordResetExpires: Date.now() + 3600000,
      });
      assert.equal(user.consumeToken(token, ip, 'passwordReset'), true);
      assert.equal(user.passwordResetToken, undefined);
      assert.equal(user.passwordResetExpires, undefined);
      assert.equal(user.passwordResetIpHash, undefined);
      // A second attempt with the same token must now fail (single-use)
      assert.equal(user.consumeToken(token, ip, 'passwordReset'), false);
    });

    it('consumeToken does NOT clear the token on failure (wrong IP)', () => {
      const token = 'a'.repeat(64);
      const user = new User({
        passwordResetToken: token,
        passwordResetIpHash: User.hashIP('10.0.0.1'),
        passwordResetExpires: Date.now() + 3600000,
      });
      assert.equal(user.consumeToken(token, ip, 'passwordReset'), false);
      // Token is preserved so a legitimate retry from the right IP still works
      assert.equal(user.passwordResetToken, token);
    });

    it('consumeToken clears a login token on success and returns true', () => {
      const token = 'b'.repeat(64);
      const user = new User({
        loginToken: token,
        loginIpHash: User.hashIP(ip),
        loginExpires: Date.now() + 3600000,
      });
      assert.equal(user.consumeToken(token, ip, 'login'), true);
      assert.equal(user.loginToken, undefined);
      assert.equal(user.consumeToken(token, ip, 'login'), false);
    });

    it('consumeToken clears an emailVerification token on success and returns true', () => {
      const token = 'c'.repeat(64);
      const user = new User({
        emailVerificationToken: token,
        emailVerificationIpHash: User.hashIP(ip),
        emailVerificationExpires: Date.now() + 3600000,
      });
      assert.equal(user.consumeToken(token, ip, 'emailVerification'), true);
      assert.equal(user.emailVerificationToken, undefined);
      assert.equal(user.consumeToken(token, ip, 'emailVerification'), false);
    });

    it('consumeToken rejects a candidate token that does not match the stored one', () => {
      // Regression: the handler must compare the token from the URL against the
      // stored token, not the stored token against itself.
      const token = 'c'.repeat(64);
      const user = new User({
        emailVerificationToken: token,
        emailVerificationIpHash: User.hashIP(ip),
        emailVerificationExpires: Date.now() + 3600000,
      });
      assert.equal(user.consumeToken('d'.repeat(64), ip, 'emailVerification'), false);
      assert.equal(user.emailVerificationToken, token);
    });
  });

  describe('IP Hashing', () => {
    it('should consistently hash the same IP', () => {
      const ip = '127.0.0.1';
      const hash1 = User.hashIP(ip);
      const hash2 = User.hashIP(ip);
      assert.equal(hash1, hash2);
    });

    it('should produce different hashes for different IPs', () => {
      const hash1 = User.hashIP('127.0.0.1');
      const hash2 = User.hashIP('192.168.1.1');
      assert.notEqual(hash1, hash2);
    });
  });

  describe('User Model Virtual Properties', () => {
    it('should check if password reset is expired', () => {
      const user = new User({
        passwordResetExpires: Date.now() - 3600000,
      });
      assert.equal(user.isPasswordResetExpired, true);
    });

    it('should check if email verification is expired', () => {
      const user = new User({
        emailVerificationExpires: Date.now() - 3600000,
      });
      assert.equal(user.isEmailVerificationExpired, true);
    });

    it('should check if login token is expired', () => {
      const user = new User({
        loginExpires: Date.now() - 3600000,
      });
      assert.equal(user.isLoginExpired, true);
    });

    it('should check if 2FA code is expired', () => {
      const user = new User({
        twoFactorExpires: Date.now() - 3600000,
      });
      assert.equal(user.isTwoFactorExpired, true);
    });
  });

  describe('User Password Handling', () => {
    it('should report no match for a malformed password hash', async () => {
      const user = new User({ password: 'invalid-hash' });
      const cb = sinon.spy();
      await user.comparePassword('password', cb);
      sinon.assert.calledOnceWithExactly(cb, null, false);
    });

    it('should handle error during password comparison', async () => {
      const user = new User({ password: 'invalid-hash' });
      const cb = sinon.spy();
      sinon.stub(bcrypt, 'verify').rejects(new Error('Verify error'));
      try {
        await user.comparePassword('password', cb);
      } finally {
        bcrypt.verify.restore();
      }
      sinon.assert.calledOnce(cb);
      assert.equal(cb.firstCall.args[0].message, 'Verify error');
    });

    it('should not call the callback again when the callback throws', async () => {
      const user = new User({ password: '$2y$10$ux4O8y0CCilFQ5JS66namekb9Hbr1AN7kwEDn2ej6e6AYw3BPqAVa' });
      const cb = sinon.stub().onFirstCall().throws(new Error('Callback error'));
      const result = await user.comparePassword('root1234', cb).catch((err) => err);
      sinon.assert.calledOnceWithExactly(cb, null, true);
      assert.equal(result.message, 'Callback error');
    });

    it('should handle password hashing error', async () => {
      const user = new User({
        email: 'test@example.com', // Add required email field
        password: 'test',
      });
      // Mock bcrypt to throw error
      sinon.stub(bcrypt, 'hash').rejects(new Error('Hash error'));

      try {
        await user.save();
        assert.fail('Should have thrown error');
      } catch (err) {
        assert.equal(err.message, 'Hash error');
      } finally {
        bcrypt.hash.restore();
      }
    });

    it('should store a hash of the password, not the password itself', async () => {
      const user = new User({
        email: 'test@example.com',
        password: 'password123',
      });
      await user.save();

      const reloaded = await User.findById(user._id);
      assert.notEqual(reloaded.password, 'password123');
      assert.equal(await bcrypt.verify('password123', reloaded.password), true);
    });

    it('should save a user without a password and leave the password unset', async () => {
      const user = new User({
        email: 'test@example.com',
      });
      await user.save();

      const reloaded = await User.findById(user._id);
      assert.equal(reloaded.password, undefined);
    });
  });

  describe('Gravatar URL Generation', () => {
    it('should generate default gravatar URL when email is missing', () => {
      const user = new User();
      const url = user.gravatar(200);
      assert.match(url, /00000000000000000000000000000000/);
    });

    it('Scenario 1: Gravatar generation when email is present - after save', async () => {
      const user = new User({
        email: 'test@gmail.com',
        password: 'password123',
      });

      await user.save();

      const sha256 = '87924606b4131a8aceeeae8868531fbb9712aaa07a5d3a756b26ce0f5d6ca674';

      assert.ok(user.profile.pictures instanceof Map);
      assert.match(user.profile.pictures.get('gravatar'), new RegExp(sha256));
      assert.equal(user.profile.pictureSource, 'gravatar');
      assert.match(user.profile.picture, new RegExp(sha256));
    });

    it('Scenario 2: Gravatar update on email change', async () => {
      const user = new User({
        email: 'user1@example.com',
        password: 'password123',
      });

      await user.save();

      const originalGravatar = user.profile.pictures.get('gravatar');
      assert.equal(user.profile.picture, originalGravatar);

      // Change email
      user.email = 'user2@example.com';
      await user.save();

      const newGravatar = user.profile.pictures.get('gravatar');
      assert.notEqual(newGravatar, originalGravatar);
      assert.equal(user.profile.picture, newGravatar);
    });

    it('Scenario 3: noMultiPictureUpgrade behavior', () => {
      const user = new User({
        email: 'test@example.com',
        password: 'password123',
      });

      user.noMultiPictureUpgrade();

      assert.ok(user.profile.pictures instanceof Map);
      assert.equal(user.profile.pictureSource, 'gravatar');
      assert.equal(user.profile.pictures.get('gravatar'), user.gravatar());
      assert.equal(user.profile.picture, user.gravatar());
    });

    it('Scenario 4: Preserve non-gravatar pictureSource', async () => {
      const user = new User({
        email: 'test@example.com',
        password: 'password123',
        profile: {
          pictureSource: 'facebook',
          picture: 'https://facebook/pic.jpg',
        },
      });

      await user.save();

      assert.equal(user.profile.pictures.get('gravatar'), user.gravatar());
      assert.equal(user.profile.picture, 'https://facebook/pic.jpg');
      assert.equal(user.profile.pictureSource, 'facebook');
    });

    it('Scenario 5: Preserve non-gravatar pictureSource - noMultiPictureUpgrade', () => {
      const user = new User({
        email: 'test@example.com',
        password: 'password123',
        profile: {
          pictureSource: 'github',
          picture: 'https://github/pic.jpg',
        },
      });

      user.noMultiPictureUpgrade();

      assert.equal(user.profile.pictures.get('gravatar'), user.gravatar());
      assert.equal(user.profile.picture, 'https://github/pic.jpg');
      assert.equal(user.profile.pictureSource, 'github');
    });

    it('Scenario 6: Legacy account upgrade path', () => {
      const user = new User({
        email: 'legacy@example.com',
        password: 'password123',
        profile: {
          picture: 'old-picture.jpg',
          // pictureSource and pictures are undefined
        },
      });

      user.noMultiPictureUpgrade();

      assert.ok(user.profile.pictures instanceof Map);
      assert.equal(user.profile.pictures.get('gravatar'), user.gravatar());
      assert.equal(user.profile.pictureSource, 'gravatar');
      assert.equal(user.profile.picture, user.gravatar());
    });

    it('Scenario 7: Map persistence', async () => {
      const user = new User({
        email: 'maptest@example.com',
        password: 'password123',
      });

      await user.save();

      const reloaded = await User.findById(user._id);

      assert.ok(reloaded.profile.pictures instanceof Map);
      assert.equal(reloaded.profile.pictures.get('gravatar'), user.gravatar());
    });

    it('Scenario 8: No duplicate gravatar entries', async () => {
      const user = new User({
        email: 'noduplicate@example.com',
        password: 'password123',
      });

      await user.save();
      const initialSize = user.profile.pictures.size;

      // Save again without changing email
      await user.save();

      assert.equal(user.profile.pictures.size, initialSize);
      assert.equal(user.profile.pictures.get('gravatar'), user.gravatar());
    });
  });

  describe('Token Cleanup on Save', () => {
    it('should clear expired tokens before save', async () => {
      const user = new User({
        email: 'test@example.com', // Add required email field
        password: 'testpassword', // Add password if it's required
        passwordResetToken: 'token',
        passwordResetExpires: Date.now() - 3600000,
        passwordResetIpHash: 'hash',
        emailVerificationToken: 'token',
        emailVerificationExpires: Date.now() - 3600000,
        emailVerificationIpHash: 'hash',
        loginToken: 'token',
        loginExpires: Date.now() - 3600000,
        loginIpHash: 'hash',
        twoFactorCode: '123456',
        twoFactorExpires: Date.now() - 3600000,
        twoFactorIpHash: 'hash',
      });

      await user.save();

      assert.equal(user.passwordResetToken, undefined);
      assert.equal(user.emailVerificationToken, undefined);
      assert.equal(user.loginToken, undefined);
      assert.equal(user.twoFactorCode, undefined);
    });
  });

  describe('Two-Factor Authentication', () => {
    describe('Code Generation', () => {
      it('should generate a 6-digit code', () => {
        const code = User.generateCode();
        assert.match(code, /^\d{6}$/);
        assert.ok(parseInt(code, 10) >= 100000, `code was ${code}`);
        assert.ok(parseInt(code, 10) <= 999999, `code was ${code}`);
      });

      it('should generate unique codes', () => {
        const codes = new Set();
        for (let i = 0; i < 100; i++) {
          codes.add(User.generateCode());
        }
        assert.ok(codes.size > 90, `only ${codes.size} different codes out of 100`);
      });
    });

    describe('2FA Code Verification', () => {
      it('should verify valid 2FA code and IP before expiration', () => {
        const code = '123456';
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          password: 'password123',
          twoFactorCode: code,
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        const isValid = user.verifyCodeAndIp(code, ip, 'twoFactor');
        assert.equal(isValid, true);
      });

      it('should reject expired 2FA code', () => {
        const code = '123456';
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          password: 'password123',
          twoFactorCode: code,
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() - 600000,
        });

        const isValid = user.verifyCodeAndIp(code, ip, 'twoFactor');
        assert.equal(isValid, false);
      });

      it('should reject invalid 2FA code', () => {
        const code = '123456';
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          password: 'password123',
          twoFactorCode: '654321',
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        const isValid = user.verifyCodeAndIp(code, ip, 'twoFactor');
        assert.equal(isValid, false);
      });

      it('should reject code from different IP', () => {
        const code = '123456';
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          password: 'password123',
          twoFactorCode: code,
          twoFactorIpHash: User.hashIP('192.168.1.1'),
          twoFactorExpires: Date.now() + 600000,
        });

        const isValid = user.verifyCodeAndIp(code, ip, 'twoFactor');
        assert.equal(isValid, false);
      });

      it('should handle missing code fields', () => {
        const code = '123456';
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          password: 'password123',
        });

        const isValid = user.verifyCodeAndIp(code, ip, 'twoFactor');
        assert.equal(isValid, false);
      });

      it('should reject empty string code', () => {
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          twoFactorCode: '123456',
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        assert.equal(user.verifyCodeAndIp('', ip, 'twoFactor'), false);
      });

      it('should reject null code', () => {
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          twoFactorCode: '123456',
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        assert.equal(user.verifyCodeAndIp(null, ip, 'twoFactor'), false);
      });

      it('should reject undefined code', () => {
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          twoFactorCode: '123456',
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        assert.equal(user.verifyCodeAndIp(undefined, ip, 'twoFactor'), false);
      });

      it('should reject code with wrong length', () => {
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          twoFactorCode: '123456',
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        assert.equal(user.verifyCodeAndIp('12345', ip, 'twoFactor'), false);
        assert.equal(user.verifyCodeAndIp('1234567', ip, 'twoFactor'), false);
      });

      it('should reject code with non-numeric characters', () => {
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          twoFactorCode: '123456',
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        assert.equal(user.verifyCodeAndIp('abcdef', ip, 'twoFactor'), false);
      });

      it('should reject when stored code is missing but other fields exist', () => {
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        assert.equal(user.verifyCodeAndIp('123456', ip, 'twoFactor'), false);
      });

      it('should reject when IP hash is missing but other fields exist', () => {
        const user = new User({
          email: 'test@example.com',
          twoFactorCode: '123456',
          twoFactorExpires: Date.now() + 600000,
        });

        assert.equal(user.verifyCodeAndIp('123456', '127.0.0.1', 'twoFactor'), false);
      });

      it('should use timing-safe comparison for codes', () => {
        const code = '123456';
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          password: 'password123',
          twoFactorCode: code,
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        const timingSafeEqualSpy = sinon.spy(crypto, 'timingSafeEqual');
        try {
          user.verifyCodeAndIp('123456', ip, 'twoFactor');
          assert.equal(timingSafeEqualSpy.calledOnce, true);

          timingSafeEqualSpy.resetHistory();
          user.verifyCodeAndIp('654321', ip, 'twoFactor');
          assert.equal(timingSafeEqualSpy.calledOnce, true);
        } finally {
          timingSafeEqualSpy.restore();
        }
      });
    });

    describe('2FA Methods Management', () => {
      it('should initialize with empty twoFactorMethods array', async () => {
        const user = await User.create({
          email: 'test@example.com',
          password: 'password123',
        });

        assert.ok(Array.isArray(user.twoFactorMethods));
        assert.equal(user.twoFactorMethods.length, 0);
        assert.equal(user.twoFactorEnabled, false);
      });

      it('should add email to twoFactorMethods', async () => {
        const user = await User.create({
          email: 'test@example.com',
          password: 'password123',
        });

        user.twoFactorEnabled = true;
        user.twoFactorMethods.push('email');
        await user.save();

        const reloaded = await User.findById(user._id);
        assert.deepEqual(reloaded.twoFactorMethods, ['email']);
        assert.equal(reloaded.twoFactorEnabled, true);
      });

      it('should add multiple 2FA methods', async () => {
        const user = await User.create({
          email: 'test@example.com',
          password: 'password123',
        });

        user.twoFactorEnabled = true;
        user.twoFactorMethods.push('email', 'totp');
        await user.save();

        const reloaded = await User.findById(user._id);
        assert.deepEqual(reloaded.twoFactorMethods, ['email', 'totp']);
      });

      it('should remove individual 2FA method', async () => {
        const user = await User.create({
          email: 'test@example.com',
          password: 'password123',
          twoFactorEnabled: true,
          twoFactorMethods: ['email', 'totp'],
        });

        user.twoFactorMethods = user.twoFactorMethods.filter((m) => m !== 'email');
        await user.save();

        const reloaded = await User.findById(user._id);
        assert.deepEqual(reloaded.twoFactorMethods, ['totp']);
      });

      it('should disable 2FA when all methods removed', async () => {
        const user = await User.create({
          email: 'test@example.com',
          password: 'password123',
          twoFactorEnabled: true,
          twoFactorMethods: ['email'],
        });

        user.twoFactorMethods = [];
        user.twoFactorEnabled = false;
        await user.save();

        const reloaded = await User.findById(user._id);
        assert.equal(reloaded.twoFactorMethods.length, 0);
        assert.equal(reloaded.twoFactorEnabled, false);
      });

      it('should accept email as a valid method', async () => {
        const user = await User.create({
          email: 'enum-test1@example.com',
          password: 'password123',
          twoFactorMethods: ['email'],
        });
        assert.deepEqual(user.twoFactorMethods, ['email']);
      });

      it('should accept totp as a valid method', async () => {
        const user = await User.create({
          email: 'enum-test2@example.com',
          password: 'password123',
          twoFactorMethods: ['totp'],
        });
        assert.deepEqual(user.twoFactorMethods, ['totp']);
      });

      it('should reject invalid 2FA method values', async () => {
        try {
          await User.create({
            email: 'enum-test3@example.com',
            password: 'password123',
            twoFactorMethods: ['sms'],
          });
          assert.fail('Should have thrown validation error');
        } catch (err) {
          assert.equal(err.name, 'ValidationError');
        }
      });
    });

    describe('2FA Virtual Properties', () => {
      it('should check if 2FA code is not expired', () => {
        const user = new User({
          twoFactorExpires: Date.now() + 600000,
        });
        assert.equal(user.isTwoFactorExpired, false);
      });
    });

    describe('2FA Token Cleanup', () => {
      it('should clear expired 2FA code on save', async () => {
        const user = new User({
          email: 'test@example.com',
          password: 'password123',
          twoFactorCode: '123456',
          twoFactorExpires: Date.now() - 600000,
          twoFactorIpHash: 'hash',
        });

        await user.save();

        assert.equal(user.twoFactorCode, undefined);
        assert.equal(user.twoFactorExpires, undefined);
        assert.equal(user.twoFactorIpHash, undefined);
      });

      it('should not clear valid 2FA code on save', async () => {
        const code = '123456';
        const user = new User({
          email: 'test@example.com',
          password: 'password123',
          twoFactorCode: code,
          twoFactorExpires: Date.now() + 600000,
          twoFactorIpHash: 'hash',
        });

        await user.save();

        assert.equal(user.twoFactorCode, code);
        assert.ok(user.twoFactorExpires != null);
        assert.equal(user.twoFactorIpHash, 'hash');
      });
    });

    describe('clearTwoFactorCode', () => {
      it('should clear all three 2FA code fields', () => {
        const user = new User({
          email: 'test@example.com',
          twoFactorCode: '123456',
          twoFactorExpires: Date.now() + 600000,
          twoFactorIpHash: 'somehash',
        });

        user.clearTwoFactorCode();

        assert.equal(user.twoFactorCode, undefined);
        assert.equal(user.twoFactorExpires, undefined);
        assert.equal(user.twoFactorIpHash, undefined);
      });

      it('should be safe to call when fields are already undefined', () => {
        const user = new User({ email: 'test@example.com' });

        user.clearTwoFactorCode();

        assert.equal(user.twoFactorCode, undefined);
        assert.equal(user.twoFactorExpires, undefined);
        assert.equal(user.twoFactorIpHash, undefined);
      });

      it('should not affect other user fields', () => {
        const user = new User({
          email: 'test@example.com',
          twoFactorEnabled: true,
          twoFactorMethods: ['email'],
          twoFactorCode: '123456',
          twoFactorExpires: Date.now() + 600000,
          twoFactorIpHash: 'somehash',
        });

        user.clearTwoFactorCode();

        assert.equal(user.twoFactorEnabled, true);
        assert.deepEqual(user.twoFactorMethods, ['email']);
        assert.equal(user.email, 'test@example.com');
      });
    });

    describe('Code consumption (single-use)', () => {
      it('should not verify after clearTwoFactorCode is called', () => {
        const code = '123456';
        const ip = '127.0.0.1';
        const user = new User({
          email: 'test@example.com',
          twoFactorCode: code,
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        assert.equal(user.verifyCodeAndIp(code, ip, 'twoFactor'), true);

        user.clearTwoFactorCode();

        assert.equal(user.verifyCodeAndIp(code, ip, 'twoFactor'), false);
      });

      it('should persist cleared state after save', async () => {
        const code = '123456';
        const ip = '127.0.0.1';
        const user = await User.create({
          email: 'consume-test@example.com',
          password: 'password123',
          twoFactorCode: code,
          twoFactorIpHash: User.hashIP(ip),
          twoFactorExpires: Date.now() + 600000,
        });

        assert.equal(user.verifyCodeAndIp(code, ip, 'twoFactor'), true);

        user.clearTwoFactorCode();
        await user.save();

        const reloaded = await User.findById(user._id);
        assert.equal(reloaded.twoFactorCode, undefined);
        assert.equal(reloaded.twoFactorExpires, undefined);
        assert.equal(reloaded.twoFactorIpHash, undefined);
        assert.equal(reloaded.verifyCodeAndIp(code, ip, 'twoFactor'), false);
      });
    });
  });
});
