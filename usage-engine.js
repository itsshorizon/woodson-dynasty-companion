/* Usage counting: the pure part. No DOM, no network. The app counts with it,
 * functions/ builds the report with it, tests run it under node.
 *
 * One record per device per day:
 *   { o: opens, n: opens from a notification, s: { screen: views }, a: { action: times } }
 * Counts only. Never text, never locations, never what a trade or message said.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.UsageEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_KEYS = 40;
  const MAX_COUNT = 999;
  const KEY = /^[a-z][a-z0-9_-]{0,23}$/;

  const emptyDay = () => ({ o: 0, n: 0, s: {}, a: {} });

  /** kind: 'open' | 'push' | 'screen' | 'action'. Unknown or malformed names are ignored. */
  function bump(rec, kind, key) {
    const r = { ...emptyDay(), ...rec };
    const up = (n) => Math.min(MAX_COUNT, (n || 0) + 1);
    if (kind === 'open') return { ...r, o: up(r.o) };
    if (kind === 'push') return { ...r, n: up(r.n) };
    const f = kind === 'screen' ? 's' : kind === 'action' ? 'a' : null;
    if (!f || !KEY.test(key || '')) return r;
    if (!(key in r[f]) && Object.keys(r[f]).length >= MAX_KEYS) return r;
    return { ...r, [f]: { ...r[f], [key]: up(r[f][key]) } };
  }

  const pad = (n) => String(n).padStart(2, '0');
  const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const add = (into, from) => Object.entries(from || {}).forEach(([k, v]) => { into[k] = (into[k] || 0) + (Number(v) || 0); });
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));

  /**
   * docs: [{ t: teamId, day: 'YYYY-MM-DD', p: platform, m: layout, o, n, s, a }]
   * since: first day to include. teamIds: every team, so quiet ones show up too.
   * Returns { since, teams: [{ team, days, opens, fromPush, last, platforms, layouts, screens, actions }],
   *           screens: { id: { views, teams } }, actions: same }. Most active team first.
   */
  function summarize(docs, since, teamIds = []) {
    const teams = {};
    const blank = (team) => ({ team, days: new Set(), opens: 0, fromPush: 0, last: null, platforms: new Set(), layouts: new Set(), screens: {}, actions: {} });
    teamIds.forEach((id) => { teams[id] = blank(id); });
    docs.filter((d) => d.day >= since && d.t != null).forEach((d) => {
      const t = teams[d.t] || (teams[d.t] = blank(d.t));
      t.days.add(d.day);
      t.opens += d.o || 0;
      t.fromPush += d.n || 0;
      if (!t.last || d.day > t.last) t.last = d.day;
      if (d.p) t.platforms.add(d.p);
      if (d.m) t.layouts.add(d.m);
      add(t.screens, d.s);
      add(t.actions, d.a);
    });
    const list = Object.values(teams);
    const across = (f) => {
      const out = {};
      list.forEach((t) => Object.entries(t[f]).forEach(([k, v]) => {
        out[k] = out[k] || { views: 0, teams: 0 };
        out[k].views += v;
        out[k].teams++;
      }));
      return Object.fromEntries(Object.entries(out).sort((a, b) => b[1].teams - a[1].teams || b[1].views - a[1].views));
    };
    return {
      since,
      teams: list.map((t) => ({
        ...t, days: t.days.size, platforms: [...t.platforms], layouts: [...t.layouts], screens: sorted(t.screens), actions: sorted(t.actions),
      })).sort((a, b) => b.days - a.days || b.opens - a.opens),
      screens: across('screens'),
      actions: across('actions'),
    };
  }

  /** votes: [{ t, a: { questionId: [optionId] }, x: note, u: ms }]. A team's newest answer counts. */
  function tallyPoll(votes) {
    const byTeam = {};
    votes.forEach((v) => { if (!byTeam[v.t] || (v.u || 0) >= (byTeam[v.t].u || 0)) byTeam[v.t] = v; });
    const answers = {};
    Object.values(byTeam).forEach((v) => Object.entries(v.a || {}).forEach(([q, picks]) => {
      answers[q] = answers[q] || {};
      (picks || []).forEach((p) => { (answers[q][p] = answers[q][p] || []).push(v.t); });
    }));
    return { teams: Object.keys(byTeam).length, answers, notes: Object.values(byTeam).filter((v) => v.x).map((v) => ({ team: v.t, text: v.x })) };
  }

  // Below this many votes, totals would give away who picked what.
  const MIN_BALLOTS = 4;

  /** Title vote totals, safe to show: { n: teams, min, think?: { teamId: votes }, hope?: {...} }. No voters, ever. */
  function ballotTotals(votes, min = MIN_BALLOTS) {
    const one = votes.map((v) => ({ t: v.t, u: v.u, a: Object.fromEntries(['think', 'hope'].map((q) => [q, [].concat(v.a?.[q] ?? []).map(String).filter((p) => /^\d+$/.test(p)).slice(0, 1)])) }));
    const { teams, answers } = tallyPoll(one);
    const out = { n: teams, min };
    Object.entries(answers).forEach(([q, picks]) => {
      const counts = Object.fromEntries(Object.entries(picks).map(([p, by]) => [p, by.length]));
      if (Object.values(counts).reduce((s, n) => s + n, 0) >= min) out[q] = counts;
    });
    return out;
  }

  return { emptyDay, bump, dayOf, summarize, tallyPoll, ballotTotals, MIN_BALLOTS, MAX_KEYS };
});
