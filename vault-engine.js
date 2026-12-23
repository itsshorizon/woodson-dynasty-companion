/* Vault rules that are easy to get wrong: who counts as a manager, and what a
 * season's finish means while it is still being played. No DOM, no network;
 * tests run it under node.
 *
 * A season: { seasonId, complete, members, teams, schedule, teamToMemberId }.
 * history = { [year]: season }.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VaultEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const years = (history) => Object.keys(history || {}).map(Number).sort((a, b) => a - b);

  /** "2022–2026", or one year, or ''. */
  function span(history) {
    const y = years(history);
    return !y.length ? '' : y.length === 1 ? String(y[0]) : `${y[0]}–${y[y.length - 1]}`;
  }

  /** Some ESPN profiles are typed in all lower case ("sarah webel"). */
  const tidy = (s) => (s && s === s.toLowerCase() ? s.replace(/(^|[\s'-])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : s);

  /**
   * Everyone who has run a team, by name. ESPN also lists accounts that joined
   * the league but never had a team; those would show up as empty managers.
   */
  function managers(history) {
    const owners = new Set();
    Object.values(history || {}).forEach((s) => Object.values(s.teamToMemberId || {}).forEach((id) => id && owners.add(id)));
    const out = new Map();
    Object.values(history || {}).forEach((s) => (s.members || []).forEach((m) => {
      if (!owners.has(m.id) || out.has(m.id)) return;
      out.set(m.id, { id: m.id, displayName: m.displayName, fullName: tidy(`${m.firstName || ''} ${m.lastName || ''}`.trim()) });
    }));
    return [...out.values()].sort((a, b) => (a.fullName || a.displayName || '').localeCompare(b.fullName || b.displayName || ''));
  }

  /** Final place, or null until the season is over. Never the playoff seed: a 1 seed isn't a champion. */
  function finish(season, team) {
    if (!season || season.complete === false) return null;
    return team && team.rankCalculatedFinal > 0 ? team.rankCalculatedFinal : null;
  }

  /** The bottom two places, whatever the league's size was that year (10 or 12 teams). */
  function inSacko(season, team) {
    const f = finish(season, team);
    return f != null && f > (season.teams || []).length - 2;
  }

  /** True once every team has played a full regular season, so season totals can be compared. */
  function regularSeasonDone(season, weeks) {
    if (season.complete) return true;
    const games = (season.teams || []).map((t) => { const r = (t.record && t.record.overall) || {}; return (r.wins || 0) + (r.losses || 0) + (r.ties || 0); });
    return games.length > 0 && Math.min(...games) >= weeks;
  }

  return { years, span, managers, finish, inSacko, regularSeasonDone };
});
