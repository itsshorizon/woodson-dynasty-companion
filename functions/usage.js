/* Daily usage report. Reads usage/* and the open poll, writes
 * usage_reports/{day} and prints the same thing to the function log, where
 * `npm run usage` picks it up. Nothing here is readable from the app. */
const U = require('./lib/usage-engine');
const E = require('./espn');
const C = require('./config');

const DAY = 86400e3;
const KEEP_DAYS = 365;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

async function usageReport(db, now = Date.now()) {
  const { teams } = await E.leagueMeta();
  const ids = Object.keys(teams).map(Number);
  const names = Object.fromEntries(ids.map((id) => [id, teams[id].name.trim()]));
  const snap = await db.collection('usage').where('day', '>=', iso(now - 30 * DAY)).get();
  const docs = snap.docs.map((d) => d.data());
  const report = { day: iso(now), names, week: U.summarize(docs, iso(now - 7 * DAY), ids), month: U.summarize(docs, iso(now - 30 * DAY), ids), polls: {} };
  for (const id of C.POLLS) {
    const votes = await db.collection('polls').doc(id).collection('votes').get();
    report.polls[id] = U.tallyPoll(votes.docs.map((d) => ({ ...d.data(), u: d.data().u?.toMillis?.() || 0 })));
  }
  await db.collection('usage_reports').doc(report.day).set(report);

  // Old counts go away on their own.
  const old = await db.collection('usage').where('day', '<', iso(now - KEEP_DAYS * DAY)).limit(400).get();
  if (!old.empty) {
    const batch = db.batch();
    old.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  return report;
}

module.exports = { usageReport };
