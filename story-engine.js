/* ===========================================================
 * Story engine: turns results into a plot. No DOM, no network.
 * Season Wrapped uses it for the story slide; the Press Room uses it so each
 * newsletter picks up where the last one left off.
 *
 *   gamesFromSchedule()  ESPN schedule -> [{ week, a, b, ap, bp }], decided games only
 *   build()              games -> each team's week-by-week log, with standings place
 *   streakAt()           current W/L streak
 *   chapters()           splits a season where it actually changed (2-4 parts)
 *   headline()           the season's shape in one line
 *   turningPoint()       the week a season turned, if it did
 *   threads()            running storylines after a given week, biggest first
 *   datedIssues()        newsletter rows -> the same rows with their season
 *   playoffs()           rounds, byes and results after the regular season
 *
 * Place is by record, then total points (the league's seeding rule).
 * =========================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StoryEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Newsletter rows, in sheet order, each with the season it belongs to. The
   * sheet stores no date, but publishing always adds a row at the bottom, so a
   * week number that falls by half a season or more means a new season began.
   * Smaller falls are a late or repeated issue. Rows without a week number stay
   * with the season around them.
   */
  const NEW_SEASON_DROP = 8;
  function datedIssues(rows, firstSeason) {
    let season = firstSeason, top = -Infinity;
    return rows.map((r) => {
      const week = parseInt(r.weekNumber, 10);
      if (Number.isFinite(week)) {
        if (top - week >= NEW_SEASON_DROP) { season++; top = week; }
        top = Math.max(top, week);
      }
      return { ...r, season };
    });
  }

  const MIN_CHAPTER = 3;
  const CLOSE = 10;     // points: a close game
  const BLOWOUT = 40;

  // Team names can end in punctuation: "beat Good Win Hunting.." -> one period.
  const tidy = (s) => s.replace(/([.!?])\.(?=\s|$)/g, '$1');
  const sum = (list, get = (x) => x) => list.reduce((s, x) => s + get(x), 0);
  const avg = (list, get) => (list.length ? sum(list, get) / list.length : 0);
  const ord = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;
  const recText = (r) => `${r.w}-${r.l}${r.t ? `-${r.t}` : ''}`;
  const recordOf = (log) => {
    const n = (c) => log.filter((g) => g.res === c).length;
    return { w: n('W'), l: n('L'), t: n('T') };
  };
  const winPct = (log) => (log.length ? avg(log, (g) => (g.res === 'W' ? 1 : g.res === 'T' ? 0.5 : 0)) : 0);

  function gamesFromSchedule(schedule, fromWeek = 1, throughWeek = Infinity) {
    return (schedule || [])
      .filter((m) => m.matchupPeriodId >= fromWeek && m.matchupPeriodId <= throughWeek
        && m.home?.teamId != null && m.away?.teamId != null && ['HOME', 'AWAY', 'TIE'].includes(m.winner))
      .map((m) => ({ week: m.matchupPeriodId, a: m.home.teamId, b: m.away.teamId, ap: m.home.totalPoints || 0, bp: m.away.totalPoints || 0 }));
  }

  /** { weeks, leagueAvg, logs: { id: [{ week, opp, pts, oppPts, margin, res, scoreRank, w, l, t, pf, place }] } } */
  function build(games) {
    const weeks = [...new Set(games.map((g) => g.week))].sort((x, y) => x - y);
    const logs = {}, weekAvg = {};
    games.forEach((g) => { logs[g.a] = []; logs[g.b] = []; });
    const ids = Object.keys(logs).map(Number);
    const tot = Object.fromEntries(ids.map((id) => [id, { w: 0, l: 0, t: 0, pf: 0 }]));
    weeks.forEach((week) => {
      const rows = games.filter((g) => g.week === week)
        .flatMap((g) => [[g.a, g.b, g.ap, g.bp], [g.b, g.a, g.bp, g.ap]]);
      weekAvg[week] = avg(rows, (r) => r[2]);
      rows.forEach(([id, opp, pts, oppPts]) => {
        const res = Math.abs(pts - oppPts) < 0.005 ? 'T' : pts > oppPts ? 'W' : 'L';
        const t = tot[id];
        t[res.toLowerCase()]++;
        t.pf += pts;
        logs[id].push({ week, opp, pts, oppPts, margin: pts - oppPts, res, scoreRank: 1 + rows.filter((r) => r[2] > pts).length, ...t });
      });
      const order = ids.slice().sort((x, y) => (tot[y].w + tot[y].t / 2) - (tot[x].w + tot[x].t / 2) || tot[y].pf - tot[x].pf);
      order.forEach((id, i) => { const last = logs[id][logs[id].length - 1]; if (last?.week === week) last.place = i + 1; });
    });
    return { weeks, weekAvg, leagueAvg: avg(games.flatMap((g) => [g.ap, g.bp])), logs, teams: ids.length };
  }

  /** { type, n } for the games in a log (oldest first). */
  function streakAt(log) {
    if (!log.length) return null;
    const type = log[log.length - 1].res;
    let n = 0;
    while (n < log.length && log[log.length - 1 - n].res === type) n++;
    return { type, n };
  }

  function longest(log, type) {
    let best = 0, run = 0;
    log.forEach((g) => { run = g.res === type ? run + 1 : 0; best = Math.max(best, run); });
    return best;
  }

  /* Best cut points: results count most, scoring vs the week's average breaks
   * ties. An extra chapter has to explain a good bit more to earn its place. */
  function cuts(log, season) {
    const v = log.map((g) => (g.res === 'W' ? 1 : g.res === 'T' ? 0.5 : 0) + 0.25 * Math.max(-1, Math.min(1, (g.pts - season.weekAvg[g.week]) / 40)));
    const sse = (i, j) => { const part = v.slice(i, j), m = avg(part); return sum(part, (x) => (x - m) ** 2); };
    const n = log.length;
    let best = null;
    const walk = (k, start, cost, ends) => {
      if (k === 1) {
        if (n - start < MIN_CHAPTER) return;
        const total = cost + sse(start, n);
        if (!best || total < best.total - 1e-9) best = { total, ends: [...ends, n] };
        return;
      }
      for (let e = start + MIN_CHAPTER; e <= n - MIN_CHAPTER * (k - 1); e++) walk(k - 1, e, cost + sse(start, e), [...ends, e]);
    };
    let pick = null;
    for (let k = 2; k <= 4 && k * MIN_CHAPTER <= n; k++) {
      best = null;
      walk(k, 0, 0, []);
      // Three parts is the default shape; a fourth has to cut the leftover by a third.
      if (best && (!pick || k <= 3 || best.total < pick.total * 0.67)) pick = best;
    }
    return pick ? pick.ends : [n];
  }

  const mood = (p) => (p >= 0.7 ? 'good' : p <= 0.34 ? 'bad' : 'even');
  function title(i, last, now, prev, move, place) {
    if (i === 0) return { good: 'Hot start', bad: 'Rough start', even: 'Feeling it out' }[now];
    if (now === 'good') return prev === 'good' ? (last ? 'The strong finish' : 'Still rolling') : (!last ? 'The turnaround' : move > 1 || prev === 'bad' && move > 0 && place <= 6 ? 'The comeback' : 'A late push');
    if (now === 'bad') return prev === 'bad' ? (last ? 'Playing it out' : 'Deeper in the hole') : (last ? (move < 0 ? 'The collapse' : 'Running on fumes') : 'The slide');
    if (last) return move > 0 ? 'A push at the end' : move < 0 ? 'Limping home' : 'Holding on';
    return prev === 'bad' ? 'Signs of life' : prev === 'good' ? 'Back to earth' : 'Trading punches';
  }

  // One telling detail for a chapter, never one an earlier chapter already used.
  function detail(part, season, now, name, starters, used) {
    const best = part.reduce((x, g) => (g.pts > x.pts ? g : x));
    const worst = part.reduce((x, g) => (g.pts < x.pts ? g : x));
    const lost = part.filter((g) => g.res === 'L'), won = part.filter((g) => g.res === 'W');
    const nearLoss = lost.slice().sort((x, y) => y.margin - x.margin)[0];
    const nearWin = won.slice().sort((x, y) => x.margin - y.margin)[0];
    const against = avg(part, (g) => g.oppPts);
    const star = part.flatMap((g) => (starters?.[g.week] || []).map((p) => ({ ...p, week: g.week, res: g.res }))).sort((x, y) => y.pts - x.pts)[0];
    const f = (x) => x.toFixed(1);
    const options = {
      high: best.scoreRank === 1 && `Your ${f(best.pts)} in Week ${best.week} led the league.`,
      star: star && star.pts >= 28 && `${star.name} went for ${f(star.pts)} in Week ${star.week}${star.res === 'L' ? ', and you still lost' : ''}.`,
      escape: nearWin && nearWin.margin < CLOSE && `You got past ${name(nearWin.opp)} by ${f(nearWin.margin)} in Week ${nearWin.week}.`,
      heartbreak: nearLoss && -nearLoss.margin < CLOSE && `${name(nearLoss.opp)} got you by ${f(-nearLoss.margin)} in Week ${nearLoss.week}.`,
      unlucky: against > season.leagueAvg + 12 && `Opponents averaged ${f(against)} against you, ${Math.round(against - season.leagueAvg)} over the league norm.`,
      soft: against < season.leagueAvg - 12 && won.length >= lost.length && `It helped that opponents averaged only ${f(against)}.`,
      low: worst.scoreRank >= season.teams - 2 && `The low point was ${f(worst.pts)} in Week ${worst.week}.`,
      plainBest: `Best week: ${f(best.pts)} in Week ${best.week}.`,
    };
    const order = {
      good: ['high', 'star', 'escape', 'soft', 'plainBest'],
      bad: ['unlucky', 'heartbreak', 'low', 'star', 'plainBest'],
      even: ['heartbreak', 'star', 'high', 'escape', 'low', 'plainBest'],
    }[now];
    const key = order.find((k) => options[k] && !used.has(k)) || 'plainBest';
    used.add(key);
    return options[key];
  }

  /** starters (optional): { week: [{ name, pts }] }. name(id) -> team name. Text speaks to "you". */
  function chapters(log, season, { name = (id) => `Team ${id}`, starters = null } = {}) {
    if (!log.length) return [];
    const ends = cuts(log, season);
    const used = new Set();
    let start = 0, prevMood = null, prevPlace = null;
    return ends.map((end, i) => {
      const part = log.slice(start, end);
      start = end;
      const now = mood(winPct(part)), place = part[part.length - 1].place;
      const move = prevPlace == null ? 0 : prevPlace - place;
      const rec = recText(recordOf(part));
      const where = prevPlace == null ? `and sat ${ord(place)}`
        : move === 0 ? `and stayed ${ord(place)}`
          : `${(now === 'bad' && move > 0) || (now === 'good' && move < 0) ? 'but' : 'and'} ${move > 0 ? 'climbed' : 'fell'} from ${ord(prevPlace)} to ${ord(place)}`;
      const out = {
        from: part[0].week, to: part[part.length - 1].week, record: rec, mood: now, place, move,
        title: title(i, i === ends.length - 1, now, prevMood, move, place),
        text: tidy(`You went ${rec} ${where}. ${detail(part, season, now, name, starters, used)}`),
      };
      prevMood = now;
      prevPlace = place;
      return out;
    });
  }

  function headline(log) {
    if (!log.length) return '';
    const places = log.map((g) => g.place), end = places[places.length - 1];
    const settled = places.slice(2);              // two weeks of standings mean nothing
    const low = Math.max(...settled), high = Math.min(...settled);
    if (low - end >= 4) return `You climbed from ${ord(low)} to ${ord(end)}`;
    if (end - high >= 3) return `You were ${ord(high)}, then finished ${ord(end)}`;
    if (low <= 4) return `Top ${low} from Week 3 on`;
    if (high >= log.length && high === low) return `Stuck in ${ord(end)}`;
    if (high === low) return `${ord(end)} place, all year long`;
    if (low - high <= 3) return `Between ${ord(high)} and ${ord(low)} all year`;
    return `Up, down, then ${ord(end)}`;
  }

  /** The chapter break with the biggest swing in results, or null for a steady season. */
  function turningPoint(log, parts) {
    let best = null;
    parts.slice(1).forEach((c, i) => {
      const p = parts[i];
      const pct = (x) => winPct(log.filter((g) => g.week >= x.from && g.week <= x.to));
      const swing = pct(c) - pct(p);
      if (Math.abs(swing) >= 0.4 && (!best || Math.abs(swing) > Math.abs(best.swing))) best = { swing, game: log.find((g) => g.week === c.from) };
    });
    return best;
  }

  /* Running storylines after the last week in `season`, biggest first.
   * Each: { teams: [id], kind, weight, text }. For the newsletter writer. */
  function threads(season, name = (id) => `Team ${id}`) {
    const out = [];
    const add = (kind, weight, teams, text) => out.push({ kind, weight, teams, text: tidy(text) });
    const week = season.weeks[season.weeks.length - 1];
    Object.entries(season.logs).forEach(([key, log]) => {
      const id = Number(key), g = log[log.length - 1];
      if (!g || g.week !== week) return;
      const me = name(id), before = log.slice(0, -1);
      const run = streakAt(log), old = streakAt(before);
      if (run.n >= 3 && run.type !== 'T') add('streak', run.n + 1, [id], `${me} ${run.type === 'W' ? 'have won' : 'have lost'} ${run.n} straight, starting in Week ${log[log.length - run.n].week}.`);
      if (old && old.n >= 3 && old.type !== g.res && old.type !== 'T') add('streak-over', old.n + 2, [id, g.opp], old.type === 'W' ? `${name(g.opp)} ended ${me}'s ${old.n}-game winning streak.` : `${me} snapped a ${old.n}-game losing streak against ${name(g.opp)}.`);
      const ago = log[log.length - 4];
      if (ago && Math.abs(ago.place - g.place) >= 3) add('standings', Math.abs(ago.place - g.place) + 1, [id], `${me} ${g.place < ago.place ? 'climbed' : 'fell'} from ${ord(ago.place)} to ${ord(g.place)} since Week ${ago.week}.`);
      const top = Math.max(...before.map((x) => x.pts), 0), low = Math.min(...before.map((x) => x.pts), Infinity);
      if (before.length >= 4 && g.pts > top) add('season-high', 4, [id], `${me}'s ${g.pts.toFixed(1)} is their season high (was ${top.toFixed(1)}).`);
      if (before.length >= 4 && g.pts < low) add('season-low', 4, [id], `${me}'s ${g.pts.toFixed(1)} is their season low (was ${low.toFixed(1)}).`);
      const met = before.filter((x) => x.opp === g.opp).pop();
      if (met && id < g.opp) {
        const w = met.res === 'W' ? me : name(g.opp), l = met.res === 'W' ? name(g.opp) : me;
        add('rematch', 5, [id, g.opp], `This was a rematch: ${w} beat ${l} by ${Math.abs(met.margin).toFixed(1)} in Week ${met.week}.${met.res !== g.res ? ' The loser got even.' : ' Same winner again.'}`);
      }
      const tight = log.slice(-5).filter((x) => x.res === 'L' && -x.margin < CLOSE);
      if (g.res === 'L' && tight.length >= 2) add('heartbreak', 3 + tight.length, [id], `${me} have ${tight.length} losses by under ${CLOSE} points in their last ${Math.min(5, log.length)} games.`);
      const routs = log.slice(-4).filter((x) => x.margin <= -BLOWOUT);
      if (g.res === 'L' && routs.length >= 2) add('blowouts', 3 + routs.length, [id], `${me} have lost ${routs.length} of their last ${Math.min(4, log.length)} by ${BLOWOUT} or more.`);
    });
    return out.sort((x, y) => y.weight - x.weight);
  }

  /** Winners-bracket games by week: { rounds: [{ week, name, byes: [id], games: [{ a, b, ap, bp, winner }] }] } */
  function playoffs(schedule, regular, lastWeek) {
    const inBracket = (schedule || []).filter((m) => m.matchupPeriodId > regular && m.playoffTierType === 'WINNERS_BRACKET');
    const weeks = [...new Set(inBracket.map((m) => m.matchupPeriodId))].sort((x, y) => x - y);
    const end = lastWeek || Math.max(0, ...weeks);
    return {
      rounds: weeks.map((week) => {
        const all = inBracket.filter((m) => m.matchupPeriodId === week);
        return {
          week, name: { 0: 'championship', 1: 'semifinal', 2: 'quarterfinal' }[end - week] || 'playoff round',
          byes: all.filter((m) => m.away?.teamId == null || m.home?.teamId == null).map((m) => (m.home || m.away).teamId),
          games: all.filter((m) => m.away?.teamId != null && m.home?.teamId != null).map((m) => ({
            a: m.home.teamId, b: m.away.teamId, ap: m.home.totalPoints || 0, bp: m.away.totalPoints || 0,
            winner: m.winner === 'HOME' ? m.home.teamId : m.winner === 'AWAY' ? m.away.teamId : null,
          })),
        };
      }),
    };
  }

  /** What happened to one team after the regular season, in one sentence. */
  const epilogue = (...args) => tidy(epilogueRaw(...args));
  function epilogueRaw(bracket, id, name = (x) => `Team ${x}`) {
    if (!bracket.rounds.length) return '';
    let line = '';
    for (const r of bracket.rounds) {
      const g = r.games.find((x) => x.a === id || x.b === id);
      if (r.byes.includes(id)) { line = 'You earned a first-round bye.'; continue; }
      if (!g) continue;
      const opp = name(g.a === id ? g.b : g.a);
      if (g.winner == null) return `${line ? `${line} ` : ''}Next chapter: ${opp} in the Week ${r.week} ${r.name}.`;
      if (g.winner !== id) return `It ended in the ${r.name} against ${opp}.`;
      line = r.name === 'championship' ? `You beat ${opp} for the title. Champions.` : `You beat ${opp} in the ${r.name}.`;
    }
    return line || 'No playoffs this time.';
  }

  return { gamesFromSchedule, build, streakAt, longest, chapters, headline, turningPoint, threads, datedIssues, playoffs, epilogue, recordOf, recText, winPct, ord, tidy, CLOSE };
});
