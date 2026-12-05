const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const sinon = require('sinon');
const mongoose = require('mongoose');

const Session = require('../models/Session');

describe('Session Model', () => {
  afterEach(() => {
    sinon.restore();
  });

  it('treats invalid userId as a no-op', async () => {
    const deleteManySpy = sinon.stub(Session, 'deleteMany').rejects(new Error('should not be called'));

    const result = await Session.removeSessionByUserId('not-a-mongo-id');
    assert.equal(result.deletedCount, 0);
    assert.equal(deleteManySpy.called, false);
  });

  it('builds a regex that matches the exact quoted ObjectId string', async () => {
    const idA = new mongoose.Types.ObjectId().toString();

    const deleteManyStub = sinon.stub(Session, 'deleteMany').callsFake(async (filter) => ({
      acknowledged: true,
      deletedCount: 123,
      filter,
    }));

    const result = await Session.removeSessionByUserId(idA);

    assert.equal(result.deletedCount, 123);
    assert.equal(deleteManyStub.calledOnce, true);

    const [filter] = deleteManyStub.firstCall.args;
    assert.ok('expires' in filter);
    assert.ok('session' in filter);

    const regex = filter.session.$regex;
    assert.ok(regex instanceof RegExp);

    // Matches exact quoted value.
    assert.equal(regex.test(`{"passport":{"user":"${idA}"}}`), true);

    // Does NOT match when the quoted id is not exact.
    assert.equal(regex.test(`{"passport":{"user":"${idA}X"}}`), false);
  });
});
