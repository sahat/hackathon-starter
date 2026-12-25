// tools/start-and-log.js
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const logPath = path.resolve(__dirname, '../..', 'tmp', 'playwright-webserver.log');
const out = fs.createWriteStream(logPath, { flags: 'w' });

// Spawn the real server using the same node executable
const child = spawn(process.execPath, [path.join(__dirname, 'start-with-memory-db.js')], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: process.env,
});

// Pipe both stdout and stderr to console and to the file
child.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  out.write(chunk);
});
child.stderr.on('data', (chunk) => {
  process.stderr.write(chunk);
  out.write(chunk);
});

// Forward exit code when child exits
child.on('close', (code) => {
  out.end();
  process.exit(code);
});

// Pass signals to the child and stay alive until it finishes its cleanup
process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));

// Ensure parent dies if child dies unexpectedly
child.on('error', (err) => {
  console.error('Failed to start child process:', err);
  out.end();
  process.exit(1);
});
