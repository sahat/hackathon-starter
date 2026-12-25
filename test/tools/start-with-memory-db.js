#!/usr/bin/env node
// test/helpers/start-with-memory-db.js
// Starts mongodb-memory-server and then starts the app (require('../../app')).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { MongoClient } = require('mongodb');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { installNockReplayFixtures } = require('./nock-server-fixtures');

(async function main() {
  try {
    // If a real MONGODB_URI is already provided, prefer it.
    if (process.env.MONGODB_URI) {
      console.log('[start-with-memory-db] Using provided MONGODB_URI');
      // Fail fast so an unusable DB is one clear error, not a crash mid-run.
      const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
      try {
        await client.connect();
        await client.db().command({ ping: 1 });
      } catch {
        console.error('\x1b[31m[start-with-memory-db] Cannot connect to MONGODB_URI. Fix it, or unset the env variable to use mongodb-memory-server.\x1b[0m');
        process.exit(1);
      } finally {
        await client.close();
      }
    } else {
      // Playwright sets MONGO_MEMORY_PARENT_DIR so it can delete the files if this process is force-killed.
      const parentDir = process.env.MONGO_MEMORY_PARENT_DIR || os.tmpdir();
      fs.mkdirSync(parentDir, { recursive: true });
      const dbPath = fs.mkdtempSync(path.join(parentDir, 'mongo-mem-'));
      const mongod = new MongoMemoryServer({ instance: { dbPath } });

      // Exit handlers cannot wait for async work, so kill mongod and delete its folder synchronously.
      process.on('exit', () => {
        mongod.instanceInfo?.instance.mongodProcess?.kill('SIGKILL');
        try {
          fs.rmSync(dbPath, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        } catch (e) {
          console.warn('[start-with-memory-db] Could not delete', dbPath, e.message);
        }
      });

      await mongod.start();
      const uri = mongod.getUri();
      process.env.MONGODB_URI = uri;
      // expose a flag so we can stop it if needed in advanced setups
      process.env.__MONGO_MEMORY_SERVER_RUNNING = '1';
      console.log('[start-with-memory-db] Started MongoMemoryServer at', uri);

      // stop once, even if several signals arrive
      let stopping = false;
      const stop = async () => {
        if (stopping) return;
        stopping = true;
        try {
          await mongod.stop();
          console.log('[start-with-memory-db] MongoMemoryServer stopped');
        } catch (e) {
          console.error('[start-with-memory-db] Error stopping MongoMemoryServer', e);
        }
        process.exit(0);
      };

      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    }

    // Ensure BASE_URL and PORT are set for the app
    process.env.PORT = process.env.PORT || '8080';
    process.env.BASE_URL = process.env.BASE_URL || `http://localhost:${process.env.PORT}`;

    // If scss build is necessary before starting the app (like npm start does), run it synchronously
    try {
      console.log('[start-with-memory-db] Building scss...');
      spawnSync('npm', ['run', 'scss'], { stdio: 'inherit' });
    } catch (e) {
      console.warn('[start-with-memory-db] SCSS build failed or not available:', e.message || e);
    }

    // Import the application after env is set so app.js picks up MONGODB_URI
    const urlMod = await import('url');
    const { pathToFileURL } = urlMod;
    const appPath = path.join(__dirname, '..', '..', 'app.js');
    await import(pathToFileURL(appPath).href);

    // Install server-side API fixtures (record/replay) AFTER app.js loads so
    // that any fetch calls app.js makes during initialization are not seen by
    // nock (which can cause "no match" errors on the first real request).
    // In live mode (no API_MODE) the installer is a no-op; in record/replay
    // modes nock is activated and (for replay) all per-URL fixture files
    // under test/fixtures/ are loaded into the interceptor.
    try {
      const result = await installNockReplayFixtures({ mode: process.env.API_MODE });
      if (process.env.API_MODE) {
        console.log(`[start-with-memory-db] nock installed (mode=${result.mode}${result.loaded != null ? `, loaded ${result.loaded} scopes` : ''})`);
      }
    } catch (err) {
      console.error('[start-with-memory-db] Failed to install nock fixtures:', err.message || err);
    }
    // keep process alive; app.listen is called inside app.js
  } catch (err) {
    console.error('[start-with-memory-db] Error starting:', err);
    process.exit(1);
  }
})();
