#!/usr/bin/env node
// Web export used locally, in CI and on Vercel. The public Supabase values come from
// scripts/web-public-config.json (the source of truth); an environment variable is used only when
// the config leaves that value empty. Values set in the environment that differ from the config
// are reported (never printed) and ignored. Then scripts/check-web-env.js checks the final values
// and `expo export` builds the web app into site/app.
const { spawnSync } = require('child_process');
const path = require('path');

const config = require('./web-public-config.json');
const env = { ...process.env };
for (const name of ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY']) {
  const fromConfig = (config[name] || '').trim();
  const fromEnv = (env[name] || '').trim();
  if (fromConfig) {
    if (fromEnv && fromEnv !== fromConfig) {
      console.warn(`[export-web] ${name} is set in the environment (for example in Vercel) to a different value; it is ignored in favour of scripts/web-public-config.json. Remove it from Vercel to silence this.`);
    }
    env[name] = fromConfig;
  } else if (fromEnv) {
    env[name] = fromEnv;
  }
}

const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', env, cwd: path.resolve(__dirname, '..') }).status ?? 1;
const check = run(process.execPath, [path.join(__dirname, 'check-web-env.js')]);
if (check !== 0) process.exit(check);
process.exit(run('npx', ['expo', 'export', '--platform', 'web', '--output-dir', 'site/app']));
