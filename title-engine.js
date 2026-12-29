/* The title race: who can still win it, who is in the final, who won.
 * Works from ESPN's schedule rows. No DOM, no network; tests run it under node.
 *
 * Only games in the winners bracket count: the last week also has a third-place
 * game and the consolation ladder, and none of those crown anyone.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TitleEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const decided = (m) => m.winner === 'HOME' || m.winner === 'AWAY';
  const winnerOf = (m) => (m.winner === 'HOME' ? m.home.teamId : m.winner === 'AWAY' ? m.away.teamId : null);
  const loserOf = (m) => (m.winner === 'HOME' ? m.away.teamId : m.winner === 'AWAY' ? m.home.teamId : null);
  const lost = (m, id) => loserOf(m) === id;
  const real = (m) => m.home?.teamId != null && m.away?.teamId != null;
  const isTitleGame = (m, lastWeek) => m.matchupPeriodId === lastWeek && m.playoffTierType === 'WINNERS_BRACKET' && real(m);

  /** ESPN's week number can move past the last fantasy week once the season ends. */
  function leagueWeek(raw) {
    const week = raw.scoringPeriodId || raw.status?.currentMatchupPeriod || 1;
    const last = raw.status?.finalScoringPeriod;
    return last > 0 ? Math.min(week, last) : week;
  }

  /**
   * Null before the semifinals, else
   * { phase: 'semis' | 'set' | 'final', week, semis: [row], game: row | null, finalists: [id, id], champion, runnerUp }.
   * 'set' can come before ESPN posts the title game, so game may be null.
   */
  function race(schedule, lastWeek) {
    if (!lastWeek) return null;
    const semis = (schedule || []).filter((m) => m.matchupPeriodId === lastWeek - 1 && m.playoffTierType === 'WINNERS_BRACKET' && real(m));
    const game = (schedule || []).find((m) => isTitleGame(m, lastWeek)) || null;
    const base = { week: lastWeek, semis, game, champion: null, runnerUp: null };
    if (game) {
      const finalists = [game.away.teamId, game.home.teamId];
      return decided(game)
        ? { ...base, phase: 'final', finalists, champion: winnerOf(game), runnerUp: loserOf(game) }
        : { ...base, phase: 'set', finalists };
    }
    if (semis.length !== 2) return null;
    const through = semis.filter(decided).map(winnerOf);
    return { ...base, phase: through.length === 2 ? 'set' : 'semis', finalists: through };
  }

  /** One team's winners-bracket run: [{ week, bye } | { week, opp, pts, oppPts, won }]. won is null until decided. */
  function road(schedule, id) {
    return (schedule || [])
      .filter((m) => m.playoffTierType === 'WINNERS_BRACKET' && (m.home?.teamId === id || m.away?.teamId === id))
      .sort((a, b) => a.matchupPeriodId - b.matchupPeriodId)
      .map((m) => {
        if (!real(m)) return { week: m.matchupPeriodId, bye: true };
        const [me, them] = m.home.teamId === id ? [m.home, m.away] : [m.away, m.home];
        return {
          week: m.matchupPeriodId, opp: them.teamId, pts: me.totalPoints || 0, oppPts: them.totalPoints || 0,
          won: decided(m) ? winnerOf(m) === id : null,
        };
      });
  }

  /** Decided games between two teams before a week: { a: wins, b: wins, games }. */
  function meetings(schedule, a, b, beforeWeek) {
    const games = (schedule || []).filter((m) => real(m) && decided(m) && m.matchupPeriodId < beforeWeek
      && [m.home.teamId, m.away.teamId].includes(a) && [m.home.teamId, m.away.teamId].includes(b));
    return { a: games.filter((m) => winnerOf(m) === a).length, b: games.filter((m) => winnerOf(m) === b).length, games: games.length };
  }

  /** Past champions, oldest first: [{ year, memberId, team }]. finish is VaultEngine.finish. */
  function champions(history, beforeYear, finish) {
    return Object.values(history || {})
      .filter((s) => s.seasonId < beforeYear)
      .sort((a, b) => a.seasonId - b.seasonId)
      .flatMap((s) => {
        const t = (s.teams || []).find((x) => finish(s, x) === 1);
        return t ? [{ year: s.seasonId, memberId: s.teamToMemberId?.[t.id] || t.owners?.[0] || null, team: t.name }] : [];
      });
  }

  /** Best starter in a lineup: { id, name, pos, slot, pts } or null. */
  function mvp(players) {
    return (players || []).filter((p) => p.slot !== 'BE' && p.slot !== 'IR' && p.pts > 0)
      .reduce((best, p) => (!best || p.pts > best.pts ? p : best), null);
  }

  /**
   * Chance each team still alive wins the title, best first: [{ id, p }].
   * sides: one list per side of the bracket, [{ id, p: chance to reach the final }].
   * beat(a, b): chance a beats b in the final.
   */
  function titleOdds(sides, beat) {
    const run = (mine, theirs, chance) => mine.map((t) => ({ id: t.id, p: t.p * theirs.reduce((s, o) => s + o.p * chance(t.id, o.id), 0) }));
    const [x, y] = sides;
    return [...run(x, y, beat), ...run(y, x, (b, a) => 1 - beat(a, b))].filter((t) => t.p > 0).sort((a, b) => b.p - a.p);
  }

  /** Whole percents that add up to 100, as text. Nobody still alive reads 0%, and nobody reads 100% early. */
  function pctLabels(ps) {
    const out = ps.map((p) => Math.floor(p * 100 + 1e-9));
    const left = Math.round(ps.reduce((s, p) => s + p, 0) * 100) - out.reduce((s, n) => s + n, 0);
    ps.map((p, i) => [p * 100 - out[i], i]).sort((a, b) => b[0] - a[0]).slice(0, left).forEach(([, i]) => { out[i] += 1; });
    return out.map((n, i) => (n < 1 && ps[i] > 0 ? '<1%' : n > 99 && ps[i] < 1 ? '>99%' : `${n}%`));
  }

  /**
   * Research odds rows with the playoffs so far laid over them: teams that are
   * out drop to 0, and the rest get the title line's own numbers and labels.
   * odds: { [id]: { titlePct, finalPct, ... } }; race and sides as above; list from titleOdds.
   */
  function applyRace(odds, race, sides, list) {
    const labels = pctLabels(list.map((t) => t.p));
    const out = {};
    Object.keys(odds).forEach((id) => {
      const i = list.findIndex((t) => String(t.id) === id);
      const reach = sides.flat().find((t) => String(t.id) === id)?.p || 0;
      const title = race.champion == null ? (i < 0 ? 0 : list[i].p) : String(race.champion) === id ? 1 : 0;
      out[id] = { ...odds[id], finalPct: reach, titlePct: title, titleLabel: race.champion == null && i >= 0 ? labels[i] : `${title * 100}%` };
    });
    return out;
  }

  const ordinal = (n) => {
    const t = n % 100;
    return `${n}${t > 10 && t < 14 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
  };

  return { lost, leagueWeek, isTitleGame, race, road, meetings, champions, mvp, titleOdds, pctLabels, applyRace, ordinal };
});
