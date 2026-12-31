/* Whose health changed since the last look. No network or database here, so
 * tests/injuries.test.js can run it on its own. */

// Before version 2 every player was remembered as Active: the statuses came from
// ESPN's box scores, and those leave injuries out. Comparing with that memory
// would tell every manager about every hurt player at once.
const VERSION = 2;

/** ESPN's league answer with view=mRoster → { [playerId]: 'ACTIVE' | 'QUESTIONABLE' | 'OUT' | ... } */
function statusesFrom(raw) {
  const out = {};
  (raw?.teams || []).forEach((t) => (t.roster?.entries || []).forEach((e) => {
    const p = e.playerPoolEntry?.player;
    if (p?.id != null && p.injuryStatus) out[p.id] = p.injuryStatus;
  }));
  return out;
}

/**
 * byTeam: boxscores().byTeam with injuryStatus filled in (null = ESPN did not say).
 * saved: the push_state/injuries document, or undefined.
 * Returns { changes: { [teamId]: [{ p, before }] }, state, first }.
 * first = there was nothing to compare with yet, so this look only remembers.
 */
function injuryChanges(byTeam, saved) {
  const known = saved?.v === VERSION ? saved.s || {} : null;
  const s = {};
  const changes = {};
  for (const [team, list] of Object.entries(byTeam)) {
    for (const p of list) {
      const before = known?.[p.id];
      const status = p.injuryStatus || before; // not knowing is not news
      if (!status) continue;
      s[p.id] = status;
      if (before && before !== status) (changes[team] = changes[team] || []).push({ p, before });
    }
  }
  return { changes, state: { v: VERSION, s }, first: !known };
}

module.exports = { statusesFrom, injuryChanges, VERSION };
