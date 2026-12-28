/* Rookie Board: who owns each pick in the next rookie draft, where it is
 * projected to land, and the real prospects in that class by tier.
 * No DOM, no network; tests run it under node.
 *
 * Ownership follows app.js renderDraftBoard: 'Owner ID' first, then the team
 * name (aliases included), and a pick with no sheet row still belongs to the
 * team it came from. Order is reverse standings, like projectedPickSlot.
 *
 * Prospects come from an NFL draft board, not a fantasy one. Their rank says
 * how early the NFL may take them, not what they are worth in this league.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RookieEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const POSITIONS = ['QB', 'RB', 'WR', 'TE'];
  // Late in the file, players the board has not ranked get filler numbers and
  // nothing marks where that starts. Its README and scoring stop at 300, so do we.
  const MAX_RANK = 300;
  const STALE_DAYS = 14;
  const TIERS = [
    { key: 'round1', label: 'Round 1 range', max: 32 },
    { key: 'day2', label: 'Day 2 range', max: 100 },
    { key: 'day3', label: 'Day 3 range', max: MAX_RANK },
  ];
  const norm = (v) => String(v == null ? '' : v).trim().toLowerCase();

  /* ---------------- ownership and order ---------------- */

  function teamByText(value, teams, aliases) {
    const v = norm(value);
    if (!v) return null;
    const direct = teams.find((t) => norm(t.name) === v)
      || teams.find((t) => norm(t.abbrev) === v || norm(t.owner) === v);
    if (direct) return direct;
    const id = aliases && aliases[v];
    return id == null ? null : teams.find((t) => t.id === Number(id)) || null;
  }

  function ownerOf(row, teams, aliases) {
    const id = row['Owner ID'];
    if (id != null && String(id).trim() !== '') {
      const byId = teams.find((t) => t.id === parseInt(id, 10));
      if (byId) return byId;
    }
    return teamByText(row['Current Owner'], teams, aliases);
  }

  /**
   * Team ids, first pick to last. `teams` is in standings order, best first.
   * `order` is the real order once the league sets it; it is used only if it
   * names every team exactly once.
   */
  function draftOrder(teams, order) {
    const ids = teams.map((t) => t.id);
    const set = (order || []).map(Number);
    const complete = ids.length > 0 && set.length === ids.length && new Set(set).size === ids.length && set.every((id) => ids.includes(id));
    return complete ? { ids: set, official: true } : { ids: ids.reverse(), official: false };
  }

  /**
   * Every pick in one year's rookie draft, in the order they would be made.
   * opts: { year, rounds, teams, draftPicks, aliases, order, snake, pickValue }
   * pickValue({ type, year, round, slot, teams }) → number, e.g. TradeEngine.pickValue.
   */
  function picks(opts) {
    const { year, rounds = 4, teams = [], draftPicks = [], aliases, order, snake = false, pickValue } = opts;
    const { ids, official } = draftOrder(teams, order);
    const n = ids.length;
    const out = [];
    for (let round = 1; round <= rounds; round++) {
      const line = snake && round % 2 === 0 ? ids.slice().reverse() : ids;
      line.forEach((origId, i) => {
        const slot = i + 1;
        const orig = teams.find((t) => t.id === origId);
        const row = draftPicks.find((p) => String(p.Year) === String(year) && String(p.Round) === String(round)
          && (teamByText(p['Original Owner'], teams, aliases) || {}).id === origId);
        const owner = row ? ownerOf(row, teams, aliases) : orig;
        out.push({
          year, round, slot,
          overall: (round - 1) * n + slot,
          label: `${round}.${String(slot).padStart(2, '0')}`,
          originalTeamId: origId,
          originalName: orig.name,
          // An owner the sheet names but we can't place stays named, never guessed.
          ownerTeamId: owner ? owner.id : null,
          ownerName: owner ? owner.name : row['Current Owner'] || 'Unknown',
          traded: !owner || owner.id !== origId,
          projected: !official,
          value: pickValue ? pickValue({ type: 'pick', year, round, slot, teams: n }) : null,
        });
      });
    }
    return out;
  }

  /** Each team's haul, richest first (by value if known, else by earliest pick). */
  function hauls(list, teams) {
    return teams.map((t) => {
      const mine = list.filter((p) => p.ownerTeamId === t.id);
      return {
        teamId: t.id, name: t.name, picks: mine, firsts: mine.filter((p) => p.round === 1).length,
        value: mine.some((p) => p.value != null) ? mine.reduce((s, p) => s + (p.value || 0), 0) : null,
      };
    }).sort((a, b) => (b.value || 0) - (a.value || 0)
      || (a.picks.length ? a.picks[0].overall : Infinity) - (b.picks.length ? b.picks[0].overall : Infinity));
  }

  /* ---------------- prospects ---------------- */

  function csvRows(text) {
    return String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim()).map((line) => {
      const out = [];
      let field = '', quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
          if (c === '"' && line[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false;
          else field += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { out.push(field.trim()); field = ''; } else field += c;
      }
      out.push(field.trim());
      return out;
    });
  }

  /**
   * Read a board file (Rank, PlayerName, School, Position, RankingDateString).
   * Returns { asOf, players }. A page that isn't the file gives no players.
   */
  function parseProspects(text) {
    const [header = [], ...rows] = csvRows(text);
    const col = Object.fromEntries(header.map((h, i) => [h, i]));
    if (!['Rank', 'PlayerName', 'School', 'Position', 'RankingDateString'].every((h) => h in col)) return { asOf: null, players: [] };
    const all = rows.map((r) => ({
      rank: Number(r[col.Rank]), name: r[col.PlayerName], school: r[col.School], pos: r[col.Position], date: r[col.RankingDateString],
    }));
    const asOf = all.map((p) => p.date).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d || '')).sort().pop() || null;
    const seen = {};
    const players = all
      .filter((p) => p.date === asOf && p.name && p.school && POSITIONS.includes(p.pos) && p.rank >= 1 && p.rank <= MAX_RANK)
      .sort((a, b) => a.rank - b.rank)
      .map(({ date, ...p }) => ({ ...p, posRank: (seen[p.pos] = (seen[p.pos] || 0) + 1) }));
    return { asOf: players.length ? asOf : null, players };
  }

  function tiers(players) {
    let min = 1;
    return TIERS.map((t) => {
      const from = min;
      min = t.max + 1;
      return { key: t.key, label: t.label, from, to: t.max, players: (players || []).filter((p) => p.rank >= from && p.rank <= t.max) };
    }).filter((t) => t.players.length);
  }

  /**
   * The whole board. opts: everything picks() takes, plus
   * { prospects: parseProspects() result, myTeamId, now }.
   * prospects.status: 'ready' | 'stale' | 'empty'. With 'empty' the picks still work.
   */
  function board(opts) {
    const list = picks(opts);
    const { asOf = null, players = [] } = opts.prospects || {};
    const now = opts.now == null ? Date.now() : new Date(opts.now).getTime();
    const days = asOf ? Math.floor((now - Date.parse(`${asOf}T00:00:00Z`)) / 86400000) : null;
    return {
      year: opts.year,
      picks: list,
      mine: opts.myTeamId == null ? [] : list.filter((p) => p.ownerTeamId === opts.myTeamId),
      hauls: hauls(list, opts.teams || []),
      orderIsOfficial: draftOrder(opts.teams || [], opts.order).official,
      prospects: {
        status: !players.length ? 'empty' : days == null || days > STALE_DAYS ? 'stale' : 'ready',
        asOf, count: players.length, tiers: tiers(players),
      },
    };
  }

  return { MAX_RANK, STALE_DAYS, draftOrder, picks, hauls, parseProspects, tiers, board };
});
