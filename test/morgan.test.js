const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { buffer } = require('node:stream/consumers');
const compression = require('compression');
const express = require('express');
const morgan = require('morgan');
const sinon = require('sinon');

// Import the morgan configuration to ensure tokens are registered
const { morganLogger, _getMorganFormat, _formatLine } = require('../config/morgan');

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
      writableFinished: true, // Set to true to indicate response complete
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

    it('should show NO_RESPONSE when the client disconnects before the headers are sent', () => {
      res._header = null;
      res.writableFinished = false;
      const formatter = morgan.compile(':transfer-state');
      const output = formatter(morgan, req, res);
      assert.equal(output, 'NO_RESPONSE');
    });

    it('should show PARTIAL when the client disconnects before the response ends', () => {
      res.writableFinished = false;
      const formatter = morgan.compile(':transfer-state');
      const output = formatter(morgan, req, res);
      assert.equal(output, 'PARTIAL');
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

describe('Morgan Logger with a real HTTP server', () => {
  // Send one request through morganLogger and return its log line and response body
  const sendRequest = async (handler, { abort = false } = {}) => {
    const app = express();
    app.use(morganLogger());
    app.get('/morgan-test', handler);
    const server = app.listen(0);
    await once(server, 'listening');

    const originalWrite = process.stdout.write;
    const logLine = new Promise((resolve) => {
      sinon.stub(process.stdout, 'write').callsFake((chunk, ...args) => {
        if (/^[\d-]+ [\d:]+ GET \/morgan-test /.test(chunk)) {
          resolve(String(chunk));
          return true;
        }
        return originalWrite.call(process.stdout, chunk, ...args);
      });
    });

    try {
      const clientReq = http.get({ port: server.address().port, path: '/morgan-test', headers: { 'Accept-Encoding': 'gzip' } });
      const [clientRes] = await once(clientReq, 'response');
      let body;
      if (abort) clientReq.destroy();
      else body = await buffer(clientRes);
      return { line: await logLine, body };
    } finally {
      process.stdout.write.restore();
      server.closeAllConnections();
      server.close();
    }
  };

  it('should log COMPLETE when the client receives the whole response', async () => {
    const { line } = await sendRequest((req, res) => res.send(Buffer.alloc(2048)));
    assert.match(line, / 2\.00KB COMPLETE /);
  });

  it('should log PARTIAL when the connection closes after the app calls res.end()', async () => {
    const { line } = await sendRequest(
      (req, res) => {
        res.write('first');
        setImmediate(() => {
          // Hold the last write. Some operating systems accept a body of any size at once, so a large body is not enough.
          sinon.stub(req.socket, '_write');
          sinon.stub(req.socket, '_writev');
          res.end('last');
          req.socket.destroy();
        });
      },
      { abort: true },
    );
    assert.match(line, / PARTIAL /);
  });

  it('should log the size of multi-byte text in bytes', async () => {
    const { line } = await sendRequest((req, res) => {
      res.write('é'.repeat(1024));
      res.end('é'.repeat(1024));
    });
    assert.match(line, / 4\.00KB COMPLETE /);
  });

  it('should not change a response sent in several writes', async () => {
    const { line, body } = await sendRequest((req, res) => {
      res.write('first ');
      res.write('second ');
      res.end('third');
    });
    assert.equal(body.toString(), 'first second third');
    assert.match(line, / 0\.02KB COMPLETE /);
  });

  it('should log the bytes written when the client disconnects before the response ends', async () => {
    const { line } = await sendRequest((req, res) => res.write('x'.repeat(2048)), { abort: true });
    assert.match(line, / 2\.00KB PARTIAL /);
  });

  it('should log chunked when the application sets the Transfer-Encoding header and sends no body', async () => {
    const { line, body } = await sendRequest((req, res) => {
      res.setHeader('Transfer-Encoding', 'chunked');
      res.end();
    });
    assert.equal(body.length, 0);
    assert.match(line, / chunked COMPLETE /);
  });

  describe('When the application sets res.locals.stat', () => {
    // Serve this test file, because it is large enough for the compression middleware to compress
    const fileName = path.basename(__filename);
    const stat = fs.statSync(__filename);
    const toKB = (bytes) => `${(bytes / 1024).toFixed(2)}KB`;

    it('should log the compressed size of an express.static() file', async () => {
      const staticFiles = express.static(__dirname, {
        setHeaders: (res, filePath, fileStat) => {
          res.locals.stat = fileStat;
        },
      });
      const { line, body } = await sendRequest([
        compression(),
        (req, res, next) => {
          req.url = `/${fileName}`;
          staticFiles(req, res, next);
        },
      ]);
      assert.ok(body.length > 0 && body.length < stat.size);
      assert.ok(line.includes(` ${toKB(body.length)} COMPLETE `), line);
    });

    it('should log the compressed size of a streamed file', async () => {
      const { line, body } = await sendRequest([
        compression(),
        (req, res) => {
          res.locals.stat = stat;
          res.type('js');
          fs.createReadStream(__filename).pipe(res);
        },
      ]);
      assert.ok(body.length > 0 && body.length < stat.size);
      assert.ok(line.includes(` ${toKB(body.length)} COMPLETE `), line);
    });

    it('should log the size of the part when the route sends part of a file', async () => {
      const { line, body } = await sendRequest((req, res) => {
        res.locals.stat = stat;
        res.status(206);
        fs.createReadStream(__filename, { start: 0, end: 1023 }).pipe(res);
      });
      assert.equal(body.length, 1024);
      assert.match(line, / 1\.00KB COMPLETE /);
    });

    it('should log no size when the response has no body', async () => {
      const { line, body } = await sendRequest((req, res) => {
        res.locals.stat = stat;
        res.status(304).end();
      });
      assert.equal(body.length, 0);
      assert.match(line, / - COMPLETE /);
    });
  });
});
