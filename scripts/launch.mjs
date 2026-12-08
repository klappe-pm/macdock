#!/usr/bin/env node
// The script each Dock app runs. Commands: open (default), reopen, start, state, stop.
import fs from 'node:fs';
import path from 'node:path';
import { launchApplication, serviceState, stopService, readConfig, logEvent, alertArguments, run } from './core.mjs';

const [command = 'open'] = process.argv.slice(2);
let embedded, app;
try {
  // Anything else must not fall through to a launch.
  if (!['open', 'reopen', 'start', 'state', 'stop'].includes(command) || process.argv.length > 3) throw new Error('Usage: launch.mjs [open|reopen|start|state|stop]');
  embedded = JSON.parse(fs.readFileSync(new URL('./app.json', import.meta.url), 'utf8'));
  // Reload central settings so disabled apps and changed launch settings take effect.
  const { applications, problems } = readConfig(embedded.managerRoot);
  app = applications.find(item => item.id === embedded.id);
  if (command === 'state') console.log(app?.enabled ? serviceState(app) : 'stopped');
  else if (command === 'stop') { if (app) await stopService(app); }
  else {
    if (!app) {
      const problem = problems.find(item => item.id === embedded.id)?.error ?? 'This project is no longer listed in config/projects.json';
      logEvent(embedded.managerRoot, embedded.id, 'failed', { error: problem.slice(0, 300) });
      throw new Error(problem);
    }
    if (!app.enabled) throw new Error('This project launcher is disabled');
    await launchApplication(app, { mode: command });
  }
} catch (error) {
  if (command === 'state') console.log('stopped');
  else {
    // Error details never include captured service logs or inherited environment values.
    console.error(error.message);
    if (command === 'open' || command === 'reopen') {
      const log = embedded && [path.join(embedded.managerRoot, 'local/logs', embedded.id + '.log'), path.join(embedded.managerRoot, 'local/logs/launcher.jsonl')].find(file => fs.existsSync(file));
      try {
        const answer = run('/usr/bin/osascript', alertArguments(error.message, Boolean(log)));
        if (log && String(answer).includes('Show Log')) run('/usr/bin/open', ['-t', log]);
      } catch {}
    }
  }
  process.exitCode = 1;
}
