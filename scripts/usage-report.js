#!/usr/bin/env node
/**
 * Who uses what: prints the latest daily usage report.
 *
 *   npm run usage           last 7 days
 *   npm run usage -- month  last 30 days
 *
 * The usageReport Cloud Function writes it every morning. This reads it from
 * the function's log with your own Firebase login, so there is no key to keep.
 */
const { execFileSync } = require('child_process');
const LEAGUE = require('../league.js');

const span = process.argv[2] === 'month' ? 'month' : 'week';
const { projects } = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', '.firebaserc'), 'utf8'));
const log = execFileSync('npx', ['-y', 'firebase-tools@14', 'functions:log', '--only', 'usageReport', '-n', '50', '--project', projects.default], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const line = log.split('\n').filter((l) => l.includes('USAGE_REPORT ')).pop();
if (!line) { console.error('No report yet. The first one appears the morning after the function is deployed.'); process.exit(1); }
const r = JSON.parse(line.slice(line.indexOf('USAGE_REPORT ') + 13));
const s = r[span];

console.log(`\nUsage since ${s.since} (report from ${r.day})\n`);
console.table(s.teams.map((t) => ({
  Team: r.names[t.team] || t.team, 'Days used': t.days, Opens: t.opens, 'From alerts': t.fromPush, Last: t.last || 'never',
  Phone: t.platforms.join(', '), Layout: t.layouts.join(', '), 'Top screens': Object.keys(t.screens).slice(0, 3).join(', '),
})));
const flat = (o) => Object.entries(o).map(([id, x]) => ({ What: id, Teams: x.teams, Times: x.views }));
console.log('\nScreens'); console.table(flat(s.screens));
console.log('\nActions'); console.table(flat(s.actions));
Object.entries(r.polls).forEach(([id, p]) => {
  console.log(`\nPoll ${id}: ${p.teams} teams answered`);
  const def = LEAGUE.poll?.id === id ? LEAGUE.poll.questions : [];
  Object.entries(p.answers).forEach(([q, opts]) => {
    const dq = def.find((x) => x.id === q);
    console.log(`  ${dq?.q || q}`);
    Object.entries(opts).sort((a, b) => b[1].length - a[1].length).forEach(([o, teams]) => {
      const label = dq?.options.find(([k]) => k === o)?.[1] || o;
      console.log(`    ${teams.length}  ${label}  (${teams.map((t) => r.names[t] || t).join(', ')})`);
    });
  });
  p.notes.forEach((n) => console.log(`  "${n.text}" - ${r.names[n.team] || n.team}`));
});
