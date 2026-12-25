const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const sinon = require('sinon');
const { flash } = require('../config/flash');

describe('flash middleware core tests', () => {
  let req, res, next;
  beforeEach(() => {
    req = { session: {} };
    res = {
      locals: {},
      render: sinon.spy(),
    };
    next = sinon.spy();
  });

  it('should store a single flash message', () => {
    flash(req, res, next);
    req.flash('info', 'hello');
    assert.deepEqual(req.session.flash.info, ['hello']);
  });

  it('should accumulate multiple flash messages of same type', () => {
    flash(req, res, next);
    req.flash('info', 'first');
    req.flash('info', 'second');
    assert.deepEqual(req.session.flash.info, ['first', 'second']);
  });

  it('should store multiple messages passed as array', () => {
    flash(req, res, next);
    req.flash('warning', ['msg1', 'msg2']);
    assert.deepEqual(req.session.flash.warning, ['msg1', 'msg2']);
  });

  it('should not expose a message type to views for an empty array', () => {
    flash(req, res, next);
    req.flash('errors', []);
    res.render('index');
    assert.deepEqual(res.locals.messages, {});
  });

  it('should keep waiting messages when adding an empty array', () => {
    flash(req, res, next);
    req.flash('errors', 'first');
    req.flash('errors', []);
    assert.deepEqual(req.session.flash.errors, ['first']);
  });

  it('should ignore an empty message and keep waiting messages', () => {
    flash(req, res, next);
    req.flash('errors', 'first');
    for (const empty of ['', undefined, null]) {
      req.flash('errors', empty);
      assert.deepEqual(req.session.flash.errors, ['first']);
    }
  });

  it('should not expose a message type to views for an empty message', () => {
    flash(req, res, next);
    req.flash('errors', undefined);
    res.render('index');
    assert.deepEqual(res.locals.messages, {});
  });

  it('should store messages of different types separately', () => {
    flash(req, res, next);
    req.flash('info', 'info1');
    req.flash('error', 'error1');
    assert.deepEqual(req.session.flash.info, ['info1']);
    assert.deepEqual(req.session.flash.error, ['error1']);
  });

  it('should retrieve and clear messages of a type', () => {
    flash(req, res, next);
    req.flash('info', 'hello');
    const msgs = req.flash('info');
    assert.deepEqual(msgs, ['hello']);
    assert.equal(req.session.flash.info, undefined);
  });

  it('should retrieve all messages grouped by type', () => {
    flash(req, res, next);
    req.flash('info', 'i1');
    req.flash('error', 'e1');
    const all = req.flash();
    assert.deepEqual(all, { info: ['i1'], error: ['e1'] });
    assert.deepEqual(req.session.flash, {});
  });

  it('should log an error for objects without msg', () => {
    const errorStub = sinon.stub(console, 'error');
    try {
      flash(req, res, next);
      req.flash('errors', { title: 'secret value' });
      req.flash('errors', [{ msg: 'ok' }, { body: 'secret value' }]);
      const logged = errorStub.args.map(([err]) => err.message);
      assert.equal(logged.length, 2);
      assert.match(logged[0], /req\.flash\('errors'\).*\["title"\]/);
      assert.match(logged[1], /req\.flash\('errors'\).*\["body"\]/);
      assert.doesNotMatch(logged.join(), /secret value/);
      res.render('index');
      assert.deepEqual(res.locals.messages, { errors: [{ msg: '[object Object]' }, { msg: 'ok' }, { msg: '[object Object]' }] });
    } finally {
      errorStub.restore();
    }
  });

  it('should not log an error for text or objects with msg', () => {
    const errorStub = sinon.stub(console, 'error');
    try {
      flash(req, res, next);
      req.flash('info', 'text');
      req.flash('info', { msg: 'object', link: '/account' });
      assert.equal(errorStub.called, false);
      res.render('index');
      assert.deepEqual(res.locals.messages, { info: [{ msg: 'text' }, { msg: 'object', link: '/account' }] });
    } finally {
      errorStub.restore();
    }
  });

  it('should return empty array for unknown type', () => {
    flash(req, res, next);
    const msgs = req.flash('unknown');
    assert.deepEqual(msgs, []);
  });

  it('should log a warning and still show messages when the middleware is registered twice', () => {
    const warnStub = sinon.stub(console, 'warn');
    try {
      flash(req, res, next);
      assert.equal(warnStub.called, false);
      flash(req, res, next);
      assert.match(warnStub.firstCall.args[0], /req\.flash already registered/);
    } finally {
      warnStub.restore();
    }
    assert.equal(next.callCount, 2);
    req.flash('info', 'hello');
    res.render('index');
    assert.deepEqual(res.locals.messages, { info: [{ msg: 'hello' }] });
  });

  it('should attach messages to res.locals on render', () => {
    flash(req, res, next);
    req.flash('info', 'hello');
    res.render('index');
    assert.deepEqual(res.locals.messages, { info: [{ msg: 'hello' }] });
    // calling again clears messages
    res.render('index');
    assert.deepEqual(res.locals.messages, {});
  });
});

describe('flash middleware integration behavior', () => {
  let req, res, next;
  beforeEach(() => {
    req = { session: {} };
    res = {
      locals: {},
      render: sinon.spy(),
    };
    next = sinon.spy();
  });

  it('should consume messages after read', () => {
    flash(req, res, next);
    req.flash('info', 'Hello'); // set a message
    // First read
    let messages = req.flash('info');
    assert.deepEqual(messages, ['Hello']);
    // Second read should be empty
    messages = req.flash('info');
    assert.deepEqual(messages, []);
  });

  it('should expose messages to res.locals.messages for views', () => {
    flash(req, res, next);
    req.flash('info', 'Hello');
    res.render('index');
    assert.deepEqual(res.locals.messages, { info: [{ msg: 'Hello' }] });
    assert.deepEqual(req.session.flash, {});
  });

  it('should have no messages by default', () => {
    flash(req, res, next);
    res.render('index');
    assert.deepEqual(res.locals.messages, {});
  });

  it('should isolate messages between sessions', () => {
    const session1 = { flash: {} };
    const session2 = { flash: {} };

    const req1 = { session: session1 };
    const res1 = { locals: {}, render: sinon.spy() };

    const req2 = { session: session2 };
    const res2 = { locals: {}, render: sinon.spy() };

    flash(req1, res1, next);
    flash(req2, res2, next);

    req1.flash('info', 'Message for session1');
    req2.flash('info', 'Message for session2');

    // Each session sees only its own messages
    assert.deepEqual(req1.flash('info'), ['Message for session1']);
    assert.deepEqual(req2.flash('info'), ['Message for session2']);
  });
});
