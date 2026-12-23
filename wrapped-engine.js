/* ===========================================================
 * Wrapped engine: every number on the Season Wrapped slides. No DOM, no network.
 * wrapped.js passes in:
 *   log      data/td-log-<season>.json (every lineup, regular season)
 *   weekly   data/weekly.json players: { id: [[week, points]] }
 *   values   data/values.json players: { id: { n, p, t, a, dv } }
 *   picks    ESPN draft picks, or null
 *   moves    { teamId: { adds, trades } }, or null
 *   rosters  { teamId: [playerId] } as of today
 *   schedule ESPN schedule (playoffs), names { teamId: name }, spots
 *
 *   league()   everything shared by all teams (build once)
 *   forTeam()  one team's slides
 *
 * "Points" always means points scored in the starting lineup, except on the
 * draft slides, which count everything a drafted player scored.
 * =========================================================== */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./story-engine.js') : root.StoryEngine, node ? require('./td-engine.js') : root.TdEngine);
  if (node) module.exports = api;
  else root.WrappedEngine = api;
})(typeof self !== 'undefined' ? self : this, function (Story, Td) {
  const BLOWOUT = 25;
  const MIN_STARTS = 3;     // to be called dead weight
  const POSITIONS = ['QB', 'RB', 'WR', 'TE'];
  const GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F'];
  const FLEX = 23;

  const sum = (list, get = (x) => x) => list.reduce((s, x) => s + get(x), 0);
  const avg = (list, get) => (list.length ? sum(list, get) / list.length : 0);
  const stdev = (list) => { const m = avg(list); return Math.sqrt(avg(list, (x) => (x - m) ** 2)); };
  const by = (get) => (a, b) => get(b) - get(a);
  const { ord, recText, recordOf } = Story;
  const f1 = (v) => v.toFixed(1);

  /** Best lineup the roster allowed: fixed slots first, then flex from what's left. */
  function bestLineup(side) {
    const pool = [...side.starters, ...side.bench].sort(by((p) => p.pts));
    const used = new Set();
    const slots = side.starters.map((p) => p.slot).sort((a, b) => (a === FLEX) - (b === FLEX));
    return sum(slots, (slot) => {
      const p = pool.find((x) => !used.has(x) && (x.elig.includes(slot) || x.slot === slot));
      if (!p) return 0;
      used.add(p);
      return Math.max(0, p.pts);
    });
  }

  /* ---------- season types ----------
   * One per team, no repeats. `score` is compared across the league; a type
   * only fits the few teams that lead it, so the label is always true. */
  const TYPES = [
    { key: 'front', name: 'The Front-Runner', emoji: '😎', score: (t) => -t.place, top: 1, stat: (t) => `${t.rec}, 1st place`, line: 'Everyone else was chasing you.' },
    { key: 'bloomer', name: 'The Late Bloomer', emoji: '🌅', score: (t) => t.second - t.first, min: 0.25, stat: (t) => `${t.firstRec}, then ${t.secondRec}`, line: 'Took a while to find the keys.' },
    { key: 'flameout', name: 'The Flameout', emoji: '🧨', score: (t) => t.first - t.second, min: 0.25, stat: (t) => `${t.firstRec}, then ${t.secondRec}`, line: 'September was a different lifetime.' },
    { key: 'heartbreak', name: 'The Heartbreak Kid', emoji: '💔', score: (t) => -t.luck, min: 1, stat: (t) => `${t.rec}, ${ord(t.pfRank)} in points`, line: 'The schedule had it out for you.' },
    { key: 'lucky', name: 'The Lucky Duck', emoji: '🍀', score: (t) => t.luck, min: 1, stat: (t) => `${t.rec}, ${ord(t.pfRank)} in points`, line: 'Better lucky than good.' },
    { key: 'overthinker', name: 'The Overthinker', emoji: '🤔', score: (t) => t.left, stat: (t) => `${Math.round(t.left)} pts misplayed`, line: 'The right lineup was right there.' },
    { key: 'sharp', name: 'The Sharpshooter', emoji: '🎯', score: (t) => t.eff, stat: (t) => `${Math.round(t.eff * 100)}% of best lineup`, line: 'You rarely started the wrong player.' },
    { key: 'coaster', name: 'The Rollercoaster', emoji: '🎢', score: (t) => t.sd, stat: (t) => `${Math.round(t.low)} to ${Math.round(t.high)} points`, line: 'Nobody knew which team would show up.' },
    { key: 'steady', name: 'The Metronome', emoji: '⏱️', score: (t) => -t.sd, stat: (t) => `±${Math.round(t.sd)} points a week`, line: 'Same score, different week.' },
    { key: 'dealer', name: 'The Dealmaker', emoji: '💼', score: (t) => t.trades, needs: 'trades', stat: (t) => `${t.trades} trades`, line: 'Your phone is always open.' },
    { key: 'waiver', name: 'The Waiver Hawk', emoji: '🦅', score: (t) => t.adds, needs: 'adds', min: 5, stat: (t) => `${t.adds} pickups`, line: 'No free agent was safe.' },
    { key: 'forget', name: 'Set It & Forget It', emoji: '😴', score: (t) => -(t.adds + t.trades), needs: 'adds', stat: (t) => `${t.adds + t.trades === 0 ? 'No' : `Only ${t.adds + t.trades}`} ${t.adds + t.trades === 1 ? 'move' : 'moves'}`, line: 'You drafted, then you napped.' },
    { key: 'crash', name: 'The Crash Dummy', emoji: '🤕', score: (t) => t.blowoutLosses, min: 3, stat: (t) => `${t.blowoutLosses} blowout losses`, line: 'When you lost, you really lost.' },
    { key: 'bully', name: 'The Bully', emoji: '🥊', score: (t) => t.blowoutWins, min: 3, stat: (t) => `${t.blowoutWins} blowout wins`, line: 'You didn\'t just win, you made a point.' },
    { key: 'nail', name: 'The Nail-Biter', emoji: '😬', score: (t) => t.closeGames, min: 2, stat: (t) => `${t.closeGames} close games`, line: 'Bad for the heart, good for the group chat.' },
    { key: 'solo', name: 'The One-Man Band', emoji: '🎸', score: (t) => t.mvpShare, stat: (t) => `${Math.round(t.mvpShare * 100)}% from ${t.mvpLast}`, line: 'One player did the heavy lifting.' },
    { key: 'streaker', name: 'The Streaker', emoji: '🔥', score: (t) => t.streak, min: 4, stat: (t) => `${t.streak} straight wins`, line: 'Once you got going, nobody could stop it.' },
  ];

  // Types that describe the whole season beat a one-stat quirk.
  const ARCS = new Set(['front', 'bloomer', 'flameout', 'heartbreak']);

  // Fit = how far a team stands out on that stat. Greedy, then swaps until no swap helps.
  function assignTypes(teams) {
    const fit = TYPES.map((type) => {
      const has = teams.every((t) => !type.needs || t[type.needs] != null);
      const v = teams.map((t) => (has ? type.score(t) : 0));
      const m = avg(v), sd = stdev(v) || 1;
      return teams.map((t, i) => {
        const rank = 1 + v.filter((x) => x > v[i] + 1e-9).length;
        if (!has || rank > (type.top || 4) || (type.min != null && v[i] < type.min)) return -50 - rank;
        return (v[i] - m) / sd + (rank === 1 ? (ARCS.has(type.key) ? 2.5 : 1) : 0);
      });
    });
    const free = new Set(TYPES.map((_, i) => i)), mine = teams.map(() => null);
    const all = fit.flatMap((row, ty) => row.map((s, te) => ({ ty, te, s }))).sort(by((x) => x.s));
    all.forEach(({ ty, te }) => { if (free.has(ty) && mine[te] == null) { mine[te] = ty; free.delete(ty); } });
    for (let moved = true, guard = 0; moved && guard < 200; guard++) {
      moved = false;
      mine.forEach((ty, a) => {
        for (const other of free) {
          if (fit[other][a] > fit[mine[a]][a] + 1e-9) { free.add(mine[a]); free.delete(other); mine[a] = other; moved = true; }
        }
        for (let b = a + 1; b < mine.length; b++) {
          if (fit[mine[b]][a] + fit[mine[a]][b] > fit[mine[a]][a] + fit[mine[b]][b] + 1e-9) { [mine[a], mine[b]] = [mine[b], mine[a]]; moved = true; }
        }
      });
    }
    return teams.map((t, i) => { const type = TYPES[mine[i]]; return { key: type.key, name: type.name, emoji: type.emoji, stat: type.stat(t), line: type.line }; });
  }

  /* ---------- players ---------- */

  function playerTotals(games) {
    const map = new Map();
    games.forEach((g) => g.me.starters.forEach((p) => {
      const x = map.get(p.id) || { id: p.id, name: p.name, pos: p.pos, pts: 0, starts: 0, best: null, worst: null, log: [] };
      const entry = { week: g.week, pts: p.pts, res: g.res };
      x.pts += p.pts;
      x.starts++;
      x.log.push(entry);
      if (!x.best || p.pts > x.best.pts) x.best = entry;
      if (!x.worst || p.pts < x.worst.pts) x.worst = entry;
      map.set(p.id, x);
    }));
    return [...map.values()].map((x) => ({ ...x, ppg: x.pts / x.starts })).sort(by((x) => x.pts));
  }

  const SUFFIX = /\s+(Jr\.?|Sr\.?|II|III|IV|V)$/;
  const lastName = (n) => { const parts = String(n).replace(SUFFIX, '').split(' '); return parts.length > 1 ? parts.slice(1).join(' ') : parts[0]; };

  /* ---------- draft ---------- */

  function draftAwards(picks, info, finish, weekly, through, startsBy) {
    if (!picks?.length) return null;
    const count = {};
    const rows = picks.slice().sort((a, b) => a.overallPickNumber - b.overallPickNumber).map((p) => {
      const who = info(p.playerId);
      const drafted = (count[who.pos] = (count[who.pos] || 0) + 1);
      const done = finish.byId[p.playerId] || { pts: 0, rank: null };
      const log = (weekly[p.playerId] || []).filter(([w]) => w <= through);
      const best = log.reduce((x, [week, pts]) => (!x || pts > x.pts ? { week, pts } : x), null);
      return {
        id: p.playerId, name: who.name, pos: who.pos, team: p.teamId, round: p.roundId, overall: p.overallPickNumber,
        drafted, finished: done.rank, pts: done.pts, best: best && best.pts > 0 ? best : null,
        starts: startsBy[p.teamId]?.get(p.playerId) || 0,
      };
    });
    // Worth = points past what the player who finished at his draft slot scored.
    rows.forEach((r) => {
      const list = finish.byPos[r.pos] || [];
      r.vsSlot = r.pts - (list[Math.min(r.drafted, list.length) - 1] || 0);
    });
    const main = rows.filter((r) => POSITIONS.includes(r.pos));
    const top = (get, list = main) => list.slice().sort(by(get))[0];
    // The best player and the steal have their own awards, so they sit out this one.
    const best = top((r) => r.pts), steal = top((r) => r.vsSlot);
    let away = null;
    main.forEach((r, i) => main.slice(i + 1, i + 7).forEach((n) => {
      if (n.pos === r.pos && n.team !== r.team && n.id !== best?.id && n.id !== steal?.id && (!away || n.pts - r.pts > away.gap)) away = { ...n, gap: n.pts - r.pts, passedBy: r.team, took: r.name };
    }));
    const most = Math.max(...main.map((r) => r.starts));
    // Nobody busts in round 20: only the first ten rounds count.
    const early = (list) => (list.some((r) => r.round <= 10) ? list.filter((r) => r.round <= 10) : list);
    const ids = [...new Set(rows.map((r) => r.team))];
    const classes = ids.map((team) => {
      const list = rows.filter((r) => r.team === team);
      return { team, pts: sum(list, (r) => r.pts), picks: list };
    }).sort(by((c) => c.pts));
    classes.forEach((c, i) => {
      c.rank = i + 1;
      c.grade = GRADES[ids.length > 1 ? Math.round((i / (ids.length - 1)) * (GRADES.length - 1)) : 0];
      c.top = c.picks.slice().sort(by((r) => r.pts));
      const mine = c.picks.filter((r) => POSITIONS.includes(r.pos));
      c.steal = top((r) => r.vsSlot, mine);
      c.bust = top((r) => -r.vsSlot, early(mine));
      c.star = c.top[0];
    });
    return {
      classes, steal, bust: top((r) => -r.vsSlot, early(main)), best, away,
      trusted: main.filter((r) => r.starts === most).sort((a, b) => (a.id === best.id) - (b.id === best.id) || b.pts - a.pts)[0],
    };
  }

  /* ---------- league ---------- */

  function league({ log, weekly = {}, values = {}, picks = null, moves = null, rosters = {}, schedule = [], names = {}, spots = 6, lastWeek = null }) {
    const s = Td.season(log);
    const through = s.weeks[s.weeks.length - 1] || 0;
    const games = [];
    Object.entries(s.games).forEach(([id, list]) => list.forEach((g) => {
      if (Number(id) < g.opp) games.push({ week: g.week, a: Number(id), b: g.opp, ap: g.me.pts, bp: g.them.pts });
    }));
    const story = Story.build(games);

    const seen = {};
    Object.values(log.weeks).forEach((w) => Object.values(w.teams).forEach((t) => t.p.forEach((r) => { seen[r[0]] = { name: r[1], pos: r[2] }; })));
    const info = (id) => {
      const v = values[id];
      return { name: v?.n || seen[id]?.name || 'Unknown player', pos: seen[id]?.pos || v?.p || '?', nfl: v?.t || null, age: v?.a ?? null, dv: v?.dv || 0 };
    };

    // Where every player finished at his position, on regular-season points.
    const finish = { byId: {}, byPos: {} };
    const pools = {};
    Object.entries(weekly).forEach(([id, rows]) => {
      const pos = info(id).pos;
      if (POSITIONS.includes(pos)) (pools[pos] = pools[pos] || []).push({ id, pts: sum(rows.filter(([w]) => w <= through), (r) => r[1]) });
    });
    Object.entries(pools).forEach(([pos, list]) => {
      list.sort(by((x) => x.pts));
      finish.byPos[pos] = list.map((x) => x.pts);
      list.forEach((x, i) => { finish.byId[x.id] = { pts: x.pts, rank: i + 1 }; });
    });

    // What an average start is worth at each position, for spotting dead weight.
    const base = {};
    const starts = Object.values(s.games).flat().flatMap((g) => g.me.starters);
    POSITIONS.forEach((pos) => { base[pos] = avg(starts.filter((p) => p.pos === pos), (p) => p.pts); });

    const half = Math.ceil(s.weeks.length / 2);
    const teams = Object.keys(s.games).map(Number).map((id) => {
      const list = s.games[id], lg = story.logs[id], scores = list.map((g) => g.me.pts);
      const players = playerTotals(list);
      const pf = sum(scores), mvp = players[0];
      const best = sum(list, (g) => bestLineup(g.me));
      let apW = 0, apL = 0, exp = 0;
      list.forEach((g) => {
        const others = Object.entries(s.games).filter(([o]) => Number(o) !== id).map(([, x]) => x.find((q) => q.week === g.week)?.me.pts).filter((x) => x != null);
        const beat = others.filter((x) => x < g.me.pts).length;
        apW += beat;
        apL += others.length - beat;
        exp += others.length ? beat / others.length : 0;
      });
      const rec = recordOf(lg);
      const aged = players.map((p) => ({ ...p, age: info(p.id).age })).filter((p) => p.age && p.pts > 0);
      return {
        id, name: names[id] || `Team ${id}`, games: list, log: lg, players, mvp, pf, record: rec, rec: recText(rec), place: lg[lg.length - 1].place,
        exp, luck: rec.w + rec.t / 2 - exp, allPlay: { w: apW, l: apL }, sd: stdev(scores), high: Math.max(...scores), low: Math.min(...scores),
        first: Story.winPct(lg.slice(0, half)), second: Story.winPct(lg.slice(half)),
        firstRec: recText(recordOf(lg.slice(0, half))), secondRec: recText(recordOf(lg.slice(half))),
        left: best - pf, eff: best ? pf / best : 0,
        adds: moves?.[id]?.adds ?? null, trades: moves?.[id]?.trades ?? null,
        blowoutLosses: lg.filter((g) => g.margin <= -BLOWOUT).length, blowoutWins: lg.filter((g) => g.margin >= BLOWOUT).length,
        closeGames: lg.filter((g) => Math.abs(g.margin) < Story.CLOSE).length,
        mvpShare: mvp.pts / pf, mvpLast: lastName(mvp.name), streak: Story.longest(lg, 'W'),
        coreAge: aged.length ? sum(aged, (p) => p.age * p.pts) / sum(aged, (p) => p.pts) : null,
        rosterValue: sum(rosters[id] || [], (p) => info(p).dv),
      };
    });
    const rank = (get) => (id) => { const v = get(teams.find((t) => t.id === id)); return 1 + teams.filter((t) => get(t) > v + 1e-9).length; };
    const ranks = {
      scoring: rank((t) => t.pf), luck: rank((t) => t.luck), consistency: rank((t) => -t.sd), allPlay: rank((t) => t.allPlay.w),
      moves: moves ? rank((t) => t.adds + t.trades) : null, young: rank((t) => -(t.coreAge || 99)), value: rank((t) => t.rosterValue),
    };
    teams.forEach((t) => { t.pfRank = ranks.scoring(t.id); });
    assignTypes(teams).forEach((type, i) => { teams[i].type = type; });

    const startsBy = Object.fromEntries(teams.map((t) => [t.id, new Map(t.players.map((p) => [p.id, p.starts]))]));
    const scores = teams.flatMap((t) => t.log.map((g) => ({ team: t.id, week: g.week, pts: g.pts }))).sort(by((x) => x.pts));
    const closest = games.map((g) => {
      const aWon = g.ap >= g.bp;
      return { week: g.week, winner: aWon ? g.a : g.b, loser: aWon ? g.b : g.a, wp: Math.max(g.ap, g.bp), lp: Math.min(g.ap, g.bp), gap: Math.abs(g.ap - g.bp) };
    }).sort((a, b) => a.gap - b.gap);
    return {
      season: log.season, through, complete: s.weeks.length >= (log.regularWeeks || 14), teams, ranks, story, info, finish, base, scores, closest, spots,
      mvps: teams.map((t) => ({ team: t.id, ...t.mvp })).sort(by((x) => x.pts)),
      draft: draftAwards(picks, info, finish, weekly, through, startsBy),
      bracket: Story.playoffs(schedule, log.regularWeeks || 14, lastWeek),
      rosters, name: (id) => names[id] || `Team ${id}`,
    };
  }

  /* ---------- one team ---------- */

  function rivals(t) {
    const map = new Map();
    t.log.forEach((g) => { map.set(g.opp, [...(map.get(g.opp) || []), g]); });
    const rows = [...map].map(([opp, log]) => ({
      opp, games: log.length, record: recordOf(log), rec: recText(recordOf(log)), pct: Story.winPct(log),
      mine: avg(log, (g) => g.pts), theirs: avg(log, (g) => g.oppPts), diff: sum(log, (g) => g.margin),
    }));
    const pick = (dir) => rows.filter((r) => (dir > 0 ? r.pct > 0.5 : r.pct < 0.5))
      .sort((a, b) => b.games - a.games || dir * (b.diff - a.diff))[0] || null;
    return { bag: pick(1), nemesis: pick(-1) };
  }

  function outlook(L, t) {
    const roster = (L.rosters[t.id] || []).map((id) => ({ id, ...L.info(id), pts: L.finish.byId[id]?.pts || 0, rank: L.finish.byId[id]?.rank || null }))
      .filter((p) => POSITIONS.includes(p.pos) && p.age);
    const old = (p) => p.age >= (p.pos === 'QB' ? 34 : p.pos === 'RB' ? 28 : 30);
    const n = L.teams.length, youngRank = L.ranks.young(t.id), valueRank = L.ranks.value(t.id);
    const contender = t.place <= L.spots, young = youngRank <= n / 2, rich = valueRank <= n / 2;
    const [title, line] = contender
      ? (young ? ['Your window is wide open', 'Winning now, with a young core. Be patient and stay greedy.'] : ['Your window is now', 'It works, but this core isn\'t getting younger. Go all in.'])
      : rich ? ['Your window is coming', 'The roster is worth more than the record. Hold steady.']
        : young ? ['Under construction', 'The core is young, but it needs more talent around it.'] : ['Time to rebuild', 'Older core, light on value. Sell the vets while someone\'s buying.'];
    return {
      title, line, youngRank, valueRank, coreAge: t.coreAge,
      young: roster.filter((p) => p.age < 26 && p.pts > 0).sort(by((p) => p.pts)).slice(0, 4),
      clock: roster.filter((p) => old(p) && p.pts > 0).sort(by((p) => p.pts)).slice(0, 2),
    };
  }

  function forTeam(L, id) {
    const t = L.teams.find((x) => x.id === id);
    if (!t) return null;
    const { mvp } = t;
    const line = Math.round(mvp.ppg);
    const recIf = (test) => recText(recordOf(mvp.log.filter(test)));
    const drag = t.players.filter((p) => p.starts >= MIN_STARTS && L.base[p.pos])
      .map((p) => ({ ...p, cost: (L.base[p.pos] - p.ppg) * p.starts }))
      .filter((p) => p.cost > 0 && p.ppg < (p.pos === 'QB' ? 12 : 10)).sort(by((p) => p.cost));   // a so-so quarterback isn't dead weight
    const lvp = drag[0] || t.players.filter((p) => p.starts >= MIN_STARTS).sort((a, b) => a.ppg - b.ppg)[0] || t.players[t.players.length - 1];
    const ppg = new Map(t.players.map((p) => [p.id, p.ppg]));
    const starts = t.games.flatMap((g) => g.me.starters.map((p) => ({ id: p.id, name: p.name, pos: p.pos, pts: p.pts, week: g.week })));
    // Lowest single start; between equals, the one you had the most reason to trust.
    const rock = starts.slice().sort((a, b) => a.pts - b.pts || ppg.get(b.id) - ppg.get(a.id))[0];
    const leaders = t.games.map((g) => ({ week: g.week, res: g.res, ...g.me.starters.reduce((x, p) => (p.pts > x.pts ? p : x)) }));
    const led = {};
    leaders.forEach((p) => { led[p.id] = (led[p.id] || 0) + 1; });
    const mostLed = leaders.slice().sort((a, b) => led[b.id] - led[a.id] || b.pts - a.pts)[0];
    const top5 = t.players.slice(0, 5).map((p) => ({ ...p, share: p.pts / t.pf }));
    const close = t.log.filter((g) => Math.abs(g.margin) < Story.CLOSE);
    const byMargin = t.log.slice().sort(by((g) => g.margin));
    const starters = Object.fromEntries(t.games.map((g) => [g.week, g.me.starters]));
    const parts = Story.chapters(t.log, L.story, { name: L.name, starters });
    const lastIn = L.teams.find((x) => x.place === L.spots);
    const missed = t.place > L.spots && lastIn && lastIn.rec === t.rec;
    return {
      ...t,
      mvpSplit: { line, over: recIf((g) => g.pts >= line), under: recIf((g) => g.pts < line) },
      mvpRank: 1 + L.mvps.findIndex((m) => m.team === id),
      top5, top5Share: sum(top5, (p) => p.share),
      lvp, drag: drag.filter((p) => p !== lvp).slice(0, 3).sort((a, b) => a.ppg - b.ppg), rock,
      leaders, mostLed: { ...mostLed, times: led[mostLed.id] }, bestGame: leaders.slice().sort(by((p) => p.pts))[0],
      ...rivals(t),
      close: recText(recordOf(close)), closeCount: close.length,
      bigWin: byMargin[0]?.margin > 0 ? byMargin[0] : null, bigLoss: byMargin[byMargin.length - 1]?.margin < 0 ? byMargin[byMargin.length - 1] : null,
      story: {
        headline: Story.headline(t.log), chapters: parts, turn: Story.turningPoint(t.log, parts),
        epilogue: missed ? `Same ${t.rec} as ${lastIn.name}, who took the last playoff spot on points.` : Story.epilogue(L.bracket, id, L.name),
      },
      draft: L.draft?.classes.find((c) => c.team === id) || null,
      outlook: outlook(L, t),
    };
  }

  return { league, forTeam, bestLineup, assignTypes, lastName, TYPES };
});
