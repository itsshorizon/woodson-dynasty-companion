/* Matchup flow: the pure part of the full-screen matchup. No DOM, no network.
 *
 * Every starter's points land while his NFL game is on, so a week has a shape:
 * who scores Thursday, who is loaded for Monday. The engine lays the week out
 * by kickoff, fills in what has happened from box scores and saved readings,
 * and plays the rest out from projections.
 *
 * A starter here is { id, name, pos, side: 'a'|'b', pts, proj, kick, state, left }:
 *   kick   kickoff in ms, or null when he has no game
 *   state  'pre' | 'in' | 'post'
 *   left   share of his game still to play (1 before kickoff, 0 after)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlowEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const GAME = 3.25 * 3600 * 1000; // how long an NFL game takes, near enough
  const NEAR = 60 * 60 * 1000;     // kickoffs this close share a window (4:05 and 4:25)
  const MARGIN_SD = 35;            // spread of a full week's margin, same as winProbFallback in app.js
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

  /** Projected points a starter still has coming. */
  const remaining = (s) => (s.kick == null || s.state === 'post' ? 0 : Math.max(0, s.proj || 0) * clamp(s.left, 0, 1));

  /** Kickoff windows, in order: [{ start, end, starters }]. */
  function windows(starters) {
    const out = [];
    starters.filter((s) => s.kick != null).sort((x, y) => x.kick - y.kick).forEach((s) => {
      const w = out[out.length - 1];
      if (w && s.kick - w.start <= NEAR) { w.starters.push(s); w.end = Math.max(w.end, s.kick + GAME); }
      else out.push({ start: s.kick, end: s.kick + GAME, starters: [s] });
    });
    return out;
  }

  /** Time axis that only runs while games are on. Returns { span, u(t) }. */
  function axis(wins) {
    const blocks = [];
    wins.forEach((w) => {
      const b = blocks[blocks.length - 1];
      if (b && w.start <= b.end) b.end = Math.max(b.end, w.end);
      else blocks.push({ start: w.start, end: w.end });
    });
    const span = sum(blocks, (b) => b.end - b.start);
    return { span, blocks, u: (t) => sum(blocks, (b) => clamp(t - b.start, 0, b.end - b.start)) };
  }

  /**
   * The week as points along the axis.
   * readings: [{ t, a, b, wp }] saved while the app was open (exact).
   * now: { t, a, b, wp }, projA/projB: ESPN's projected finals (null once decided).
   * Returns null when no starter has a kickoff time, else
   * { past, future, wins, span, u } with points { u, t, a, b, wp?, est?, start?, proj? }.
   */
  function flow({ starters, readings = [], now, projA = null, projB = null, over = false }) {
    const wins = windows(starters);
    if (!wins.length) return null;
    const { span, blocks, u } = axis(wins);
    const kickoff = wins[0].start;
    const lastEnd = blocks[blocks.length - 1].end;
    const nowT = over ? Math.max(lastEnd, kickoff) : now.t;
    const nowU = over ? span : u(nowT);
    const side = (k) => starters.filter((s) => s.side === k && s.kick != null);

    // Points a starter had by time t, spread evenly over the part he has played.
    const had = (s, t) => {
      if (s.state === 'pre' || t <= s.kick) return 0;
      const end = s.state === 'in' ? Math.max(s.kick + 1, nowT) : s.kick + GAME;
      return (s.pts || 0) * clamp((t - s.kick) / (end - s.kick), 0, 1);
    };
    const midGame = (t) => starters.some((s) => s.kick != null && s.kick < t && t < s.kick + GAME);

    const past = [{ u: 0, t: kickoff, a: 0, b: 0, start: true }];
    if (over || nowT > kickoff) {
      const marks = [];
      wins.forEach((w) => [w.start, w.end].forEach((t) => {
        if (t > kickoff && u(t) < nowU) marks.push({ u: u(t), t, a: sum(side('a'), (s) => had(s, t)), b: sum(side('b'), (s) => had(s, t)), est: midGame(t) });
      }));
      const real = readings.filter((r) => r.t > kickoff && r.t <= nowT && u(r.t) < nowU && (r.a || r.b)).map((r) => ({ ...r, u: u(r.t) }));
      // A guess right beside a real reading only adds a kink.
      const near = span * 0.02;
      const keep = marks.filter((p) => !p.est || !real.some((r) => Math.abs(r.u - p.u) < near));
      past.push(...keep, ...real);
      past.sort((x, y) => x.u - y.u || x.t - y.t);
      if (nowU > 0) past.push({ u: nowU, t: nowT, a: now.a, b: now.b, wp: now.wp });
    }
    const end = past[past.length - 1];

    const future = [];
    if (!over && projA != null && projB != null && nowU < span) {
      // What each starter still brings by time t. Scaled so the race ends on ESPN's number.
      const adds = (s, t) => {
        const from = Math.max(s.kick, Math.min(nowT, s.kick + GAME * 0.95));
        return remaining(s) * clamp((t - from) / (s.kick + GAME - from), 0, 1);
      };
      const scale = (k, cur, proj) => { const r = sum(side(k), remaining); return r > 0 ? Math.max(0, proj - cur) / r : 0; };
      const ka = scale('a', end.a, projA), kb = scale('b', end.b, projB);
      const times = new Set();
      wins.forEach((w) => { for (let i = 0; i <= 6; i++) times.add(w.start + ((w.end - w.start) * i) / 6); });
      [...times].sort((x, y) => x - y).filter((t) => u(t) > nowU).forEach((t) => {
        const p = { u: u(t), t, a: end.a + ka * sum(side('a'), (s) => adds(s, t)), b: end.b + kb * sum(side('b'), (s) => adds(s, t)), proj: true };
        if (future.length && future[future.length - 1].u === p.u) future.pop();
        future.push(p);
      });
    }
    return { past, future, wins, span, u };
  }

  /** Lead changes and each side's biggest lead over a run of points. */
  function leads(pts) {
    let changes = 0, leader = 0, bigA = 0, bigB = 0;
    pts.forEach((p) => {
      const lead = Math.sign(Math.round((p.a - p.b) * 100));
      if (lead && leader && lead !== leader) changes++;
      if (lead) leader = lead;
      bigA = Math.max(bigA, p.a - p.b);
      bigB = Math.max(bigB, p.b - p.a);
    });
    return { changes, bigA, bigB };
  }

  // Normal curve and its inverse.
  function cdf(z) {
    const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
    const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
    return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
  }
  function inverse(p) {
    let lo = -4, hi = 4;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (cdf(mid) < p) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }

  /**
   * What if these starters finish on these points?
   * picks: { [id]: final points }, winA: today's win chance for side a (0 to 1).
   * With no picks the answer is winA. Naming a player's score also takes his
   * uncertainty out of the week.
   */
  function whatIf({ starters, picks, winA, projA, projB }) {
    const pre = sum(starters, (s) => Math.max(0, s.proj || 0)) || 1;
    let a = projA, b = projB, open = 0, all = 0;
    starters.forEach((s) => {
      const r = remaining(s);
      all += r;
      if (picks[s.id] == null || !r) { open += r; return; }
      const d = picks[s.id] - ((s.state === 'in' ? s.pts || 0 : 0) + r);
      if (s.side === 'a') a += d; else b += d;
    });
    const moved = (a - projA) - (b - projB);
    if (open === all) return { winA, a, b };
    const sd = (r) => Math.max(5, MARGIN_SD * Math.sqrt(Math.min(1, r / pre)));
    const mean = inverse(clamp(winA, 0.001, 0.999)) * sd(all);
    return { winA: clamp(cdf((mean + moved) / sd(open)), 0.01, 0.99), a, b };
  }

  return { GAME, remaining, windows, axis, flow, leads, whatIf };
});
