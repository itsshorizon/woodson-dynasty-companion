/* ===========================================================
 * Plays engine: turns ESPN's play-by-play for one NFL game into plays with
 * league fantasy points on them. No DOM, no network: plays.js fetches the
 * game and tests run this under node (tests/plays.test.js).
 *
 *   parseGame(raw, { posOf })  ESPN game summary → { teams, drives, plays, players, now }
 *   playsOf(game, id)          one player's plays, newest first, with a running total
 *   latestPlay(game, id)       that player's last play that scored points
 *   scorers(game)              everyone on offense with fantasy points, highest first
 *   fieldX(game, teamId, y)    ESPN's yard line → yards from that team's own goal
 *
 * ESPN puts no player ids on a play, only "J.Goff pass short left to S.LaPorta".
 * Names are matched against the same game's box score, which does have ids.
 * =========================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlaysEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // League scoring (data/seasons/2026/league.json): full PPR, tight ends 1.5.
  const PTS = { passYd: .04, passTd: 6, int: -2, rushYd: .1, rushTd: 6, rec: 1, recTe: 1.5, recYd: .1, recTd: 6, two: 2, fumLost: -2, retTd: 6 };
  const r2 = (n) => Math.round(n * 100) / 100 || 0; // || 0 turns -0 into 0
  const num = (v) => Number(v) || 0;
  const SUFFIX = /\s+(Jr\.?|Sr\.?|II|III|IV|V)$/;
  const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
  // Clock stoppages and the like: nothing happened on the field.
  const SKIP = /^(?:timeout|official timeout|two-minute|end )/i;

  /* ---- Box score: ids, names and each player's totals ---- */
  function readBox(raw, posOf) {
    const players = new Map();
    ((raw.boxscore || {}).players || []).forEach((t) => {
      const teamId = String(t.team?.id);
      (t.statistics || []).forEach((g) => (g.athletes || []).forEach((a) => {
        const id = Number(a.athlete?.id);
        if (!id) return;
        let p = players.get(id);
        if (!p) {
          const name = a.athlete.displayName || '';
          const [first, ...rest] = name.replace(SUFFIX, '').split(' ');
          p = { id, teamId, name, last: rest.join(' ') || first, first: plain(first), key: plain(rest.join(' ') || first), pos: posOf(id) || '', roles: new Set(), s: {} };
          players.set(id, p);
        }
        p.roles.add(g.name);
        const v = {};
        (g.keys || []).forEach((k, i) => { v[k] = num(a.stats?.[i]); });
        const s = p.s;
        if (g.name === 'passing') {
          const [cmp, att] = String(a.stats?.[0] || '').split('/');
          Object.assign(s, { cmp: num(cmp), att: num(att), passYd: v.passingYards, passTd: v.passingTouchdowns, int: v.interceptions });
        } else if (g.name === 'rushing') Object.assign(s, { car: v.rushingAttempts, rushYd: v.rushingYards, rushTd: v.rushingTouchdowns });
        else if (g.name === 'receiving') Object.assign(s, { rec: v.receptions, recYd: v.receivingYards, recTd: v.receivingTouchdowns });
        else if (g.name === 'fumbles') s.fumLost = v.fumblesLost;
        else if (g.name === 'kickReturns') s.krTd = v.kickReturnTouchdowns;
        else if (g.name === 'puntReturns') s.prTd = v.puntReturnTouchdowns;
      }));
    });
    return players;
  }

  const recValue = (p) => (p?.pos === 'TE' ? PTS.recTe : PTS.rec);
  const lineOf = (p) => {
    const s = p.s, out = [];
    const add = (label, count, pts) => { if (count && pts) out.push({ label, count, pts: r2(pts) }); };
    add('passing yards', s.passYd, s.passYd * PTS.passYd);
    add('passing TD', s.passTd, s.passTd * PTS.passTd);
    add('interception', s.int, s.int * PTS.int);
    add('rushing yards', s.rushYd, s.rushYd * PTS.rushYd);
    add('rushing TD', s.rushTd, s.rushTd * PTS.rushTd);
    add('reception', s.rec, s.rec * recValue(p));
    add('receiving yards', s.recYd, s.recYd * PTS.recYd);
    add('receiving TD', s.recTd, s.recTd * PTS.recTd);
    add('return TD', (s.krTd || 0) + (s.prTd || 0), ((s.krTd || 0) + (s.prTd || 0)) * PTS.retTd);
    add('2-point play', s.two, s.two * PTS.two);
    add('fumble lost', s.fumLost, s.fumLost * PTS.fumLost);
    return out;
  };

  /* ---- Finding a player at a spot in the text ---- */
  // "Ja.Williams to DET 40": initials up to the first dot, then the last name.
  function nameAt(players, text, teamId, role) {
    const m = /^\s*([A-Z][A-Za-z']{0,8})\.\s?(?=[A-Z])/.exec(text);
    if (!m) return null;
    const init = plain(m[1]);
    const rest = text.slice(m[0].length);
    let best = [], len = 0;
    for (const p of players.values()) {
      if (p.teamId !== teamId || !p.first.startsWith(init)) continue;
      const lit = p.last.length;
      const said = rest.slice(0, lit);
      if (plain(said) !== p.key || /[A-Za-z]/.test(rest[lit] || '')) continue;
      if (lit > len) { best = [p]; len = lit; } else if (lit === len) best.push(p);
    }
    // Nicknames: the box score says Bam Knight, the play says Z.Knight.
    if (!best.length) {
      best = [...players.values()].filter((p) => p.teamId === teamId && p.roles.has(role)
        && plain(rest.slice(0, p.last.length)) === p.key && !/[A-Za-z]/.test(rest[p.last.length] || ''));
    }
    if (best.length > 1) {
      const fit = best.filter((p) => p.roles.has(role));
      if (fit.length) best = fit;
    }
    const raw = /^[A-Z][A-Za-z'’-]*(?:\. ?[A-Z][A-Za-z'’-]*)?/.exec(rest);
    // Two teammates it could be: name the play, credit nobody.
    if (best.length !== 1) return { id: null, short: `${m[1]}. ${raw ? raw[0] : ''}`.trim(), pos: '' };
    return best[0];
  }

  const yardsIn = (t) => { const m = /\bfor (-?\d+) yards?/.exec(t); return m ? Number(m[1]) : 0; };

  /* Yards that count. The text gives where the runner got to, but the official
   * number moves when the ball comes loose or a hold wipes out part of a run. */
  function officialYards(t, main, play) {
    const y = yardsIn(main);
    if (/FUMBLES/.test(t) && !/RECOVERED by/.test(t)) {
      // Picked up himself: every yard counts. By a teammate: only ground given up does.
      return / recovered by /.test(t) ? Math.min(y, num(play.statYardage)) : num(play.statYardage);
    }
    const hold = /(?:NULLIFIED.*?PENALTY on [^,]*,|PENALTY on [^,]*, (?:Offensive|Illegal Block|Illegal Crackback|Tripping|Chop|Clipping|Low Block))[^.]*?enforced at ((?:[A-Z]+ )?\d+)/.exec(t);
    const loose = /FUMBLES.*?(?:touched at|RECOVERED by \S+ at) ((?:[A-Z]+ )?-?\d+)/.exec(t);
    const spot = (hold || loose)?.[1];
    const goal = /TOUCHDOWN NULLIFIED/.test(t) && /enforced at ([A-Z]+) /.exec(t);
    const end = goal ? `${goal[1]} 0` : / (?:to|at) ((?:[A-Z]+ )?\d+) for -?\d+ yards?/.exec(main)?.[1];
    if (!spot || !end || play.start?.yardsToEndzone == null) return y;
    const at = 100 - num(play.start.yardsToEndzone) + y; // yards from the offense's own goal
    const [side, n] = spot.includes(' ') ? spot.split(' ') : ['', spot];
    // A runner caught behind the line is moved up to where the ball came out.
    const back = (at2) => (y < 0 && !hold ? Math.min(0, y + at2 - at) : Math.min(y, y + at2 - at));
    if (!side) return back(50);
    const endSide = end.includes(' ') ? end.split(' ')[0] : '';
    if (!endSide) return y;
    const far = (side === endSide) === (at > 50); // is the spot on the defense's half?
    return back(far ? 100 - num(n) : num(n));
  }

  /* Scoring plays sometimes come in ESPN's short form instead:
   * "Ladd McConkey 6 Yd pass from Justin Herbert (Cameron Dicker Kick)". */
  function readBrief(t, players, teamId) {
    const m = /^(.+?) (-?\d+) Yd (pass from (.+?)|Run|Rush|Field Goal|[A-Za-z ]*Return[^(]*)(?: \((.*)\))?\.?$/i.exec(t);
    if (!m) return null;
    const full = (name) => [...players.values()].find((p) => plain(p.name.replace(SUFFIX, '')) === plain(String(name || '').replace(SUFFIX, ''))) || null;
    const a = full(m[1]), yds = Number(m[2]), how = m[3].toLowerCase();
    const credits = [];
    let out;
    if (how.startsWith('pass')) {
      const b = full(m[4]);
      out = { kind: 'pass', who: a, from: b, yds, td: true };
      if (b) credits.push([b, yds * PTS.passYd + PTS.passTd, { pass: 1 }]);
      if (a) credits.push([a, recValue(a) + yds * PTS.recYd + PTS.recTd, { rec: 1 }]);
    } else if (/^ru/.test(how)) {
      out = { kind: 'rush', who: a, yds, td: true };
      if (a) credits.push([a, yds * PTS.rushYd + PTS.rushTd, { rush: 1 }]);
    } else if (/field goal/.test(how) && !/return/.test(how)) return { out: { kind: 'fg', who: a, yds, good: true }, credits };
    else {
      const kick = /punt|kick/.test(how) && !/blocked/.test(how);
      out = { kind: /punt/.test(how) ? 'punt' : kick ? 'kickoff' : 'other', who: a, yds, td: true, ret: kick };
      if (a && kick) credits.push([a, PTS.retTd, { td: 1 }]);
    }
    const two = /^(.+?) (?:pass to (.+?)|run) for two-point conversion/i.exec(m[5] || '');
    if (two) [two[1], two[2]].map(full).forEach((p) => { if (p && p.teamId === teamId) { credits.push([p, PTS.two, { two: 1 }]); p.s.two = (p.s.two || 0) + 1; } });
    return { out, credits };
  }

  /* One play's text → { kind, yds, td, credits: [{ p, pts, what }] } */
  function readPlay(play, players) {
    let t = String(play.text || '').replace(/\s+/g, ' ').trim();
    if (/REVERSED/.test(t)) t = t.split(/REVERSED\.?/).pop().trim();
    const teamId = String(play.start?.team?.id || '');
    const out = { kind: 'other', yds: 0, td: false, who: null, from: null, dir: '', credits: [], noPlay: /No Play/i.test(t) };
    if (!teamId) return out;
    const credit = (p, pts, what) => {
      if (!p) return;
      const c = out.credits.find((x) => x.p === p && !what.two);
      if (c && !what.two) { c.pts = r2(c.pts + pts); Object.assign(c.what, what); } else out.credits.push({ p, pts: r2(pts), what });
    };
    const brief = readBrief(t, players, teamId);
    if (brief) {
      Object.assign(out, brief.out);
      brief.credits.forEach(([p, pts, what]) => credit(p, pts, what));
      return out;
    }
    // The try after a touchdown is its own little play in the same text.
    let tryText = '';
    const cut = t.search(/TWO-POINT CONVERSION ATTEMPT/);
    if (cut >= 0) { tryText = t.slice(cut).replace(/^TWO-POINT CONVERSION ATTEMPT\.?\s*/, ''); t = t.slice(0, cut); }
    // "(No Huddle, Shotgun)", "M.Skura reported in as eligible.", "Direct snap to I.Williams."
    const lead = (s) => s.replace(/^(?:\([^)]*\)\s*|[A-Z].{0,60}?reported in as eligible\.\s*|Direct snap to [A-Z][A-Za-z']*\.\s?[A-Za-z'’-]+\.\s*)+/, '');
    t = lead(t);
    out.kind = /kicks (?:-?\d+ yards|onside)/.test(t) ? 'kickoff' : /\bpunts\b/.test(t) ? 'punt' : /field goal/.test(t) ? 'fg' : 'other';
    if (out.noPlay) { out.kind = 'penalty'; return out; }

    const defTd = /INTERCEPTED|RECOVERED by/.test(t);
    const scored = /TOUCHDOWN(?! NULLIFIED)/.test(t);
    if (out.kind === 'kickoff' || out.kind === 'punt') {
      // "K.Hill to PHI 37 for 16 yards": the returner is on the other team.
      const muff = /([A-Z][A-Za-z']*\.\s?[A-Z][^.]*?) MUFFS catch.*RECOVERED by/.exec(t);
      const foe = muff && [...players.values()].find((p) => p.teamId !== teamId);
      const p = foe && nameAt(players, muff[1], foe.teamId, 'puntReturns');
      if (p) { out.who = p; out.ret = true; credit(p, PTS.fumLost, { lost: 1 }); return out; }
      const m = /\. ([A-Z][A-Za-z']*\.\s?[A-Z].*? (?:to|for|pushed|ran) .*)$/.exec(t);
      if (m) {
        const other = [...players.values()].find((p) => p.teamId !== teamId);
        const ret = other && nameAt(players, m[1], other.teamId, out.kind === 'punt' ? 'puntReturns' : 'kickReturns');
        if (ret) {
          out.who = ret; out.yds = yardsIn(m[1]); out.ret = true;
          if (scored) { out.td = true; credit(ret, PTS.retTd, { td: 1 }); }
          if (/FUMBLES.*RECOVERED by/.test(t)) credit(ret, PTS.fumLost, { lost: 1 });
        }
      }
      return out;
    }
    if (out.kind === 'fg') { out.good = /is GOOD/.test(t); out.yds = num((/(\d+) yard field goal/.exec(t) || [])[1]); out.who = nameAt(players, t, teamId, 'kicking'); return out; }

    // A bad snap gets its own sentence, then the real play follows it.
    const snap = /^\S+ to \S+(?: -?\d+)? for (-?\d+) yards?\. FUMBLES, (?:and recovers|recovered by [^.]*\.[^.]*?) at [A-Z]+ -?\d+\. (?=[A-Z][A-Za-z']*\.)/.exec(t);
    const lostSnap = snap ? { name: t.split(' ')[0], yds: num(snap[1]) } : null;
    if (snap) t = t.slice(snap[0].length);

    const aborted = /(?:^|Aborted\. )([A-Z][A-Za-z']*\.\s?[A-Z][^.]*?) FUMBLES(?: \(Aborted\))? at /.exec(t);
    if (aborted) {
      const p = nameAt(players, aborted[1], teamId, 'passing');
      out.kind = 'snap'; out.who = p;
      if (/RECOVERED by/.test(t)) { out.lost = true; credit(p, PTS.fumLost, { lost: 1 }); return out; }
      const on = /and recovers at [A-Z]* ?-?\d+\. (.*)$/.exec(t);
      if (!on) return out;
      if (/^\S+ \S*(?: \S+)? for (?:-?\d+|no gain)|^\S+ to /.test(on[1]) && !/ pass /.test(on[1])) {
        out.kind = 'rush'; out.yds = Math.max(0, num(play.statYardage)); out.td = scored; // lost ground is charged to the team
        credit(p, out.yds * PTS.rushYd + (scored ? PTS.rushTd : 0), { rush: 1 });
        return out;
      }
      t = on[1];
    }

    const me = nameAt(players, t, teamId, / pass /.test(t.slice(0, 40)) ? 'passing' : 'rushing');
    if (!me) return out;
    // Everything after the first ball carrier's name, up to a fumble.
    const main = t.split(/ FUMBLES/)[0];
    const lost = /FUMBLES/.test(t) && /RECOVERED by/.test(t);
    const pass = / pass (incomplete )?(short|deep)?\s?(left|right|middle)?\s?/.exec(main);
    let carrier = me;
    if (pass) {
      out.from = me; out.dir = [pass[2], pass[3]].filter(Boolean).join(' ');
      if (/INTERCEPTED/.test(t)) {
        out.kind = 'int'; out.who = me; credit(me, PTS.int, { int: 1 });
        return out;
      }
      const to = /\bto (?=[A-Z][A-Za-z']*\.\s?[A-Z])/.exec(main.slice(pass.index));
      const rec = to && nameAt(players, main.slice(pass.index + to.index + 3), teamId, 'receiving');
      out.who = rec || null;
      if (pass[1]) { out.kind = 'inc'; return out; }
      out.kind = 'pass'; out.yds = officialYards(t, main, play); out.td = scored && !defTd;
      const lat = /\. Lateral to (?=[A-Z])(.*)$/.exec(main);
      const mate = lat && nameAt(players, lat[1], teamId, 'receiving');
      if (mate) { const more = yardsIn(lat[1]); out.more = more; credit(mate, more * PTS.recYd + (out.td ? PTS.recTd : 0), { lat: more }); }
      credit(me, (out.yds + (out.more || 0)) * PTS.passYd + (out.td ? PTS.passTd : 0), { pass: 1 });
      if (rec) credit(rec, recValue(rec) + out.yds * PTS.recYd + (out.td && !mate ? PTS.recTd : 0), { rec: 1 });
      carrier = rec;
    } else if (/\bsacked\b/.test(main)) {
      out.kind = 'sack'; out.who = me; out.yds = yardsIn(main);
    } else if (/\bspiked\b/.test(main)) {
      out.kind = 'spike'; out.who = me;
    } else if (/ (?:kneels|scrambles|left|right|up the|rushed|rushes|to|for|pushed|ran) ?/.test(main)) {
      out.kind = / kneels/.test(main) ? 'kneel' : 'rush';
      out.who = me; out.yds = officialYards(t, main, play) + (lostSnap && t.startsWith(lostSnap.name) ? lostSnap.yds : 0); out.td = scored && !defTd;
      const d = / (scrambles )?((?:left|right) (?:end|tackle|guard)|up the middle)/.exec(main);
      out.dir = d ? d[2] : ''; out.scramble = / scrambles/.test(main);
      credit(me, out.yds * PTS.rushYd + (out.td ? PTS.rushTd : 0), { rush: 1 });
    } else return out;
    if (lost && carrier) { credit(carrier, PTS.fumLost, { lost: 1 }); out.lost = true; }

    if (tryText && /ATTEMPT SUCCEEDS/.test(tryText)) {
      const a = nameAt(players, lead(tryText), teamId, 'passing');
      const to = / pass .*?\bto (?=[A-Z][A-Za-z']*\.)/.exec(tryText);
      const b = to && nameAt(players, tryText.slice(to.index + to[0].length), teamId, 'receiving');
      [a, b].forEach((p) => { if (p) { credit(p, PTS.two, { two: 1 }); if (p.id) p.s.two = (p.s.two || 0) + 1; } });
    }
    return out;
  }

  const plural = (n, w) => `${n} ${w}${Math.abs(n) === 1 ? '' : 's'}`;
  const nameOf = (p) => (p ? (p.id ? p.last : p.short) : '');

  // What one player did on a play: "20-yard run", "Pass to LaPorta, 9 yards".
  function doing(r, p) {
    const y = r.yds;
    const mine = r.credits.find((c) => c.p === p);
    const only2 = mine && Object.keys(mine.what).join() === 'two';
    if (only2) return '2-point conversion';
    if (mine?.what.lat != null) return `Lateral, ${plural(mine.what.lat, 'yard')}`;
    const tail = mine?.what.lost ? ', lost fumble' : '';
    if (r.kind === 'int') return p === r.from ? 'Interception thrown' : 'Interception';
    if (r.kind === 'pass') {
      if (p === r.from && p !== r.who) return `Pass to ${nameOf(r.who) || 'a teammate'}, ${plural(y, 'yard')}${tail}`;
      return (y > 0 ? `${y}-yard catch` : y < 0 ? `Catch, loss of ${-y}` : 'Catch, no gain') + tail;
    }
    if (r.kind === 'inc') return p === r.from ? `Incomplete${r.who ? ` to ${nameOf(r.who)}` : ' pass'}` : 'Incomplete';
    if (r.kind === 'sack') return `Sacked, loss of ${Math.abs(y)}${tail}`;
    if (r.kind === 'kneel') return 'Kneel down';
    if (r.kind === 'snap') return `Bad snap${tail}`;
    if (r.kind === 'rush') return (y > 0 ? `${y}-yard ${r.scramble ? 'scramble' : 'run'}` : y < 0 ? `${r.scramble ? 'Scramble' : 'Run'}, loss of ${-y}` : `${r.scramble ? 'Scramble' : 'Run'}, no gain`) + tail;
    if (r.ret) return `${r.kind === 'punt' ? 'Punt' : 'Kickoff'} return, ${plural(y, 'yard')}${tail}`;
    return '';
  }

  // The whole play in one line, for the full game.
  function titleOf(r, raw) {
    const who = nameOf(r.who), from = nameOf(r.from), y = r.yds;
    switch (r.kind) {
      case 'pass': return `${from} to ${who || 'a teammate'} ${y > 0 ? `for ${plural(y, 'yard')}` : y < 0 ? `for a loss of ${-y}` : 'for no gain'}`;
      case 'inc': return `${from} incomplete${who ? ` to ${who}` : ''}`;
      case 'int': return `${from} intercepted`;
      case 'rush': return `${who} ${y > 0 ? `${y}-yard ${r.scramble ? 'scramble' : 'run'}` : y < 0 ? `run, loss of ${-y}` : 'run, no gain'}`;
      case 'sack': return `${who} sacked, loss of ${Math.abs(y)}`;
      case 'kneel': return `${who} kneels`;
      case 'snap': return `${who} fumbles the snap`;
      case 'spike': return `${who} spikes it`;
      case 'fg': return `${r.yds ? `${r.yds}-yard field` : 'Field'} goal ${r.good ? 'is good' : 'missed'}`;
      case 'punt': return r.ret ? `Punt, ${who} returns it ${plural(y, 'yard')}` : 'Punt';
      case 'kickoff': return r.ret ? `Kickoff, ${who} returns it ${plural(y, 'yard')}` : 'Kickoff';
      case 'penalty': { const m = /PENALTY on [^,]*, ([^,]+), (-?\d+) yards?/i.exec(raw); return m ? `Penalty: ${m[1]}` : 'Penalty, no play'; }
      default: return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    }
  }

  function parseGame(raw, { posOf = () => '' } = {}) {
    const comp = raw.header?.competitions?.[0] || {};
    const teams = {};
    (comp.competitors || []).forEach((c) => {
      const t = c.team || {};
      teams[String(t.id)] = { id: String(t.id), abbr: t.abbreviation || '', name: t.name || t.nickname || t.displayName || '', color: t.color || '', alt: t.alternateColor || '', home: c.homeAway === 'home', score: num(c.score) };
    });
    const players = readBox(raw, posOf);
    const st = comp.status || {};
    const game = {
      teams, players, state: st.type?.state || 'pre', detail: st.type?.shortDetail || '',
      period: num(st.period), clock: st.displayClock || '', drives: [], plays: [], now: null,
    };
    // While a game is on, the drive in progress is listed on its own, and
    // sometimes again with the finished ones.
    const seen = new Map();
    [...(raw.drives?.previous || []), raw.drives?.current].filter(Boolean).forEach((d) => {
      const old = seen.get(d.id);
      if (!old || (d.plays || []).length >= (old.plays || []).length) seen.set(d.id, d);
    });
    const done = new Set();
    for (const d of seen.values()) {
      const drive = { id: d.id, teamId: String(d.team?.id || ''), text: d.description || '', result: d.displayResult || '', plays: [] };
      (d.plays || []).forEach((p) => {
        if (done.has(p.id)) return;
        done.add(p.id);
        const type = p.type?.text || '';
        if (SKIP.test(type) || SKIP.test(p.text || '')) return;
        const r = readPlay(p, players);
        const teamId = String(p.start?.team?.id || drive.teamId);
        const play = {
          id: String(p.id), teamId, driveId: d.id, period: num(p.period?.number), clock: p.clock?.displayValue || '', at: Date.parse(p.wallclock) || 0,
          down: p.start?.down > 0 ? p.start.shortDownDistanceText || '' : '',
          kind: r.kind, td: r.td || (!!p.scoringPlay && /TOUCHDOWN/.test(p.text || '')), scoring: !!p.scoringPlay, yds: r.yds, dir: r.dir,
          title: titleOf(r, p.text), text: String(p.text || '').replace(/\s+/g, ' ').trim(),
          from: num(p.start?.yardLine), to: num(p.end?.yardLine), endTeam: p.end?.team?.id ? String(p.end.team.id) : '',
          home: num(p.homeScore), away: num(p.awayScore),
          credits: r.credits.map((c) => ({ id: c.p.id, name: nameOf(c.p), pts: c.pts, what: doing(r, c.p), two: !!c.what.two && Object.keys(c.what).length === 1 })),
          target: r.kind === 'inc' && r.who?.id ? r.who.id : null, sacked: r.kind === 'sack' ? r.who?.id || null : null,
        };
        drive.plays.push(play);
        game.plays.push(play);
        game.now = { teamId: play.endTeam || teamId, y: play.to, down: num(p.end?.down), dist: num(p.end?.distance), text: p.end?.down > 0 ? p.end.downDistanceText || '' : '' };
      });
      if (drive.plays.length) game.drives.push(drive);
    }
    for (const p of players.values()) {
      p.line = lineOf(p);
      p.pts = r2(p.line.reduce((s, x) => s + x.pts, 0));
    }
    return game;
  }

  function playsOf(game, id) {
    let total = 0;
    const out = [];
    game.plays.forEach((play) => {
      const mine = play.credits.filter((c) => c.id === id);
      if (!mine.length) {
        if (play.target === id || play.sacked === id) out.push({ play, pts: 0, total: r2(total), what: play.target === id ? 'Incomplete' : `Sacked, loss of ${Math.abs(play.yds)}` });
        return;
      }
      const pts = r2(mine.reduce((s, c) => s + c.pts, 0));
      total += pts;
      out.push({ play, pts, total: r2(total), what: mine.map((c) => c.what).join(', ') });
    });
    return out.reverse();
  }

  function latestPlay(game, id) {
    for (let i = game.plays.length - 1; i >= 0; i--) {
      const mine = game.plays[i].credits.filter((c) => c.id === id);
      if (mine.length) return { play: game.plays[i], pts: r2(mine.reduce((s, c) => s + c.pts, 0)), what: mine[0].what };
    }
    return null;
  }

  const scorers = (game) => [...game.players.values()].filter((p) => p.line.length && ['passing', 'rushing', 'receiving', 'kickReturns', 'puntReturns'].some((r) => p.roles.has(r))).sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));

  // ESPN counts every yard line from the home team's goal.
  const fieldX = (game, teamId, y) => (game.teams[teamId]?.home ? y : 100 - y);

  return { PTS, parseGame, playsOf, latestPlay, scorers, fieldX, plural };
});
