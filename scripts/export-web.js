#!/usr/bin/env node
// Web export used locally, in CI and on Vercel. Fills EXPO_PUBLIC_SUPABASE_* from
// scripts/web-public-config.json when the environment does not set them (environment wins),
// checks them (scripts/check-web-env.js), then runs `expo export` for the web into site/app.
const { spawnSync } = require('child_process');
const path = require('path');

const config = require('./web-public-config.json');
const env = { ...process.env };
for (const name of ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY']) {
  if (!(env[name] || '').trim() && (config[name] || '').trim()) env[name] = config[name].trim();
}

const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', env, cwd: path.resolve(__dirname, '..') }).status ?? 1;
const check = run(process.execPath, [path.join(__dirname, 'check-web-env.js')]);
if (check !== 0) process.exit(check);
process.exit(run('npx', ['expo', 'export', '--platform', 'web', '--output-dir', 'site/app']));
