const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const morgan = require('morgan');
const sinon = require('sinon');

// Import the morgan configuration to ensure tokens are registered
const { _getMorganFormat, _formatLine } = require('../config/morgan');

describe('Morgan Configuration Tests', () => {
  let req;
  let res;
  let clock;
  const originalEnv = process.env.NODE_ENV;

  beforeEach(() => {
    // Mock request
    req = {
      method: 'GET',
      url: '/test',
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'remote-addr': '127.0.0.1',
      },
      ip: '127.0.0.1',
    };

    // Enhanced mock response
    res = {
      statusCode: 200,
      _header: true, // Set to true to indicate headers sent
      finished: true, // Set to true to indicate response complete
      _headers: {}, // for storing headers
      getHeader(name) {
        return this._headers[name.toLowerCase()];
      },
      get(name) {
        return this.getHeader(name);
      },
      setHeader(name, value) {
        this._headers[name.toLowerCase()] = value;
      },
    };

    // Fix the date for consistent testing
    clock = sinon.useFakeTimers(new Date('2024-01-01T12:00:00').getTime());
  });

  afterEach(() => {
    clock.restore();
    sinon.restore();
    process.env.NODE_ENV = originalEnv;
  });

  describe('Status Coloring', () => {
    it('should color status codes correctly', () => {
      const testCases = [
        { status: 200, color: '\x1b[32m' }, // green
        { status: 304, color: '\x1b[36m' }, // cyan
        { status: 404, color: '\x1b[33m' }, // yellow
        { status: 500, color: '\x1b[31m' }, // red
      ];

      testCases.forEach(({ status, color }) => {
        res.statusCode = status;
        const output = _formatLine(morgan, req, res);
        assert.match(output, new RegExp(RegExp.escape(`${color}${status}\x1b[0m`)));
      });
    });

    it('should emit real escape sequences rather than escaped text', () => {
      res.statusCode = 500;
      assert.doesNotMatch(_formatLine(morgan, req, res), /\\u001b/);
    });
  });

  describe('Custom Token: short-date', () => {
    it('should format date correctly', () => {
      const formatter = morgan.compile(':short-date');
      const output = formatter(morgan, req, res);
      assert.equal(output, '2024-01-01 12:00:00');
    });
  });

  describe('Custom Token: parsed-user-agent', () => {
    it('should parse user agent correctly', () => {
      const formatter = morgan.compile(':parsed-user-agent');
      const output = formatter(morgan, req, res);
      assert.equal(output, 'Windows/Chrome v120');
    });

    it('should handle unknown user agent', () => {
      req.headers['user-agent'] = undefined;
      const formatter = morgan.compile(':parsed-user-agent');
      const output = formatter(morgan, req, res);
      assert.equal(output, 'Unknown');
    });
  });

  describe('Custom Token: bytes-sent', () => {
    it('should format bytes correctly', () => {
      res.setHeader('Content-Length', '2048');
      const formatter = morgan.compile(':bytes-sent');
      const output = formatter(morgan, req, res);
      assert.equal(output, '2.00KB');
    });

    it('should handle missing content length', () => {
      const formatter = morgan.compile(':bytes-sent');
      const output = formatter(morgan, req, res);
      assert.equal(output, '-');
    });
  });

  describe('Custom Token: transfer-state', () => {
    it('should show correct transfer state', () => {
      const formatter = morgan.compile(':transfer-state');
      const output = formatter(morgan, req, res);
      assert.equal(output, 'COMPLETE');
    });
  });

  describe('Complete Morgan Format', () => {
    // const { _getMorganFormat } = require('../config/morgan');

    it('should combine all tokens correctly in development', () => {
      process.env.NODE_ENV = 'development';
      const formatter = morgan.compile(_getMorganFormat());
      const output = formatter(morgan, req, res);
      assert.match(output, /127\.0\.0\.1/); // Should include IP in development
    });

    it('should exclude IP address in production', () => {
      process.env.NODE_ENV = 'production';
      const formatter = morgan.compile(_getMorganFormat());
      const output = formatter(morgan, req, res);
      assert.doesNotMatch(output, /127\.0\.0\.1/); // Should not include IP
      assert.match(output, / - /); // Should have hyphen instead
    });
  });
});
