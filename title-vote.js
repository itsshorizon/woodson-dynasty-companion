/* ===========================================================
 * The league vote on the title card (Beta 1.55): who do you think will win,
 * and who do you hope wins. Drawn inside title.js.
 *
 * Nobody can see how anyone voted. A vote goes to Firestore
 * polls/title-{season}/votes/{uid}, which no device can read back. The server
 * (functions/votes.js) counts one vote per team and publishes only totals, on
 * polls/title-{season}, once enough teams have voted.
 *
 * This phone keeps its own picks in localStorage: { id, t: teamId, a: { think, hope }, sent }.
 * =========================================================== */
const TV_KEY = 'titleVote';
const TV_ASKS = { think: ['I think', 'Who do you think will win?'], hope: ['I hope', 'Who do you hope wins?'] };
const TV = { totals: null, sending: false };
const tvId = () => `title-${CONFIG.SEASON}`;

function tvSaved() {
  const v = usageRead(TV_KEY, null);
  return v && v.id === tvId() && v.t === state.myTeamId ? v : { id: tvId(), t: state.myTeamId, a: {}, sent: true };
}

// Voting stops at the title game's first kickoff.
const tvOpen = (r, m) => r.phase !== 'final' && !(m && (tgIsLive(m) || m.home.score + m.away.score > 0));
const tvCount = (q) => Object.values(TV.totals?.[q] || {}).reduce((s, n) => s + n, 0);

// ids: the teams still alive, in the order the card shows them.
function tvHTML(r, m, ids) {
  if (!SOCIAL.on || ids.length < 2) return '';
  const open = tvOpen(r, m);
  const { a, sent } = tvSaved();
  const mine = Object.fromEntries(Object.keys(TV_ASKS).map((q) => [q, ids.includes(a[q]) ? a[q] : null]));
  const voted = mine.think != null && mine.hope != null;
  const results = TV.totals && (voted || !open); // see results after voting, so they don't sway anyone
  if (!open && !tvCount('think') && !tvCount('hope')) return '';

  const row = (q) => {
    const counts = ids.map((id) => TV.totals?.[q]?.[id] || 0);
    const total = counts.reduce((s, n) => s + n, 0);
    const show = results && total > 0;
    const label = show ? TitleEngine.pctLabels(counts.map((n) => n / total)) : [];
    return `<div class="tg-vote-row ${ids.length > 2 ? 'many' : ''}" role="group" aria-label="${TV_ASKS[q][1]}"><span class="tg-vote-q">${TV_ASKS[q][0]}</span>${ids.map((id, i) => `
      <button type="button" class="tg-vote-opt" data-vote="${q}:${id}" aria-pressed="${mine[q] === id}" ${open ? '' : 'disabled'}
        aria-label="${tgName(id)}${show ? `, ${label[i]}` : ''}" style="--team:${LEAGUE.teamColors[id] || '#b8b8b8'};--share:${show ? pct(counts[i] / total) : 0}%">
        ${teamLogoHTML(tgTeam(id), 20)}${ids.length === 2 && !show ? `<span class="tg-vote-name">${tgName(id)}</span>` : ''}${show ? `<b>${label[i]}</b>` : ''}</button>`).join('')}</div>`;
  };

  const n = TV.totals?.n || 0, min = TV.totals?.min || UsageEngine.MIN_BALLOTS;
  const votes = `${n} ${n === 1 ? 'vote' : 'votes'}`;
  const foot = !open ? `${votes}. Voting closed at kickoff.`
    : !voted ? 'Pick one in each row to see results.'
      : !sent ? 'Saving your vote…'
        : tvCount('think') && tvCount('hope') ? `${votes} in. You can switch until kickoff.`
          : `Vote saved. Results show once ${min} teams vote.`;
  return `<div class="tg-vote"><div class="tg-key"><span>League vote</span><span>🔒 Anonymous</span></div>
    ${Object.keys(TV_ASKS).map(row).join('')}
    <p class="tg-vote-foot" role="status">${foot}</p></div>`;
}

// One line under the champion: how the league did.
function tvFinalHTML(r) {
  const say = (q, words) => (tvCount(q) ? `${TV.totals[q][r.champion] || 0} of ${tvCount(q)} ${words}` : '');
  const line = [say('think', 'called it'), say('hope', 'hoped for it')].filter(Boolean).join(' · ');
  return line ? `<span class="tg-vote-final">League vote: ${line}</span>` : '';
}

function tvPick(el) {
  if (state.myTeamId == null) { showTeamPicker(); return; }
  const [q, id] = el.dataset.vote.split(':');
  const v = tvSaved();
  if (v.a[q] === Number(id)) return;
  usageWrite(TV_KEY, { ...v, a: { ...v.a, [q]: Number(id) }, sent: false });
  renderTitleCard();
  tvSend();
}

// Saves whatever this phone still has waiting, so a vote made offline goes out later.
async function tvSend() {
  const v = tvSaved();
  if (v.sent || TV.sending || !SOCIAL.ready) return;
  TV.sending = true;
  let ok = true;
  try {
    if (usageLocal()) console.log('title vote (not saved here)', JSON.stringify(v.a));
    else {
      await SOCIAL.db.collection('polls').doc(tvId()).collection('votes').doc(SOCIAL.uid).set({
        uid: SOCIAL.uid, t: v.t, a: Object.fromEntries(Object.entries(v.a).map(([q, id]) => [q, [String(id)]])), x: '',
        u: firebase.firestore.FieldValue.serverTimestamp(),
      });
    }
    const now = tvSaved();
    if (JSON.stringify(now.a) === JSON.stringify(v.a)) usageWrite(TV_KEY, { ...now, sent: true });
  } catch (err) {
    ok = false;
    console.error('Title vote failed:', err);
    toast('Your vote did not save. The app will try again.', 'error');
  } finally {
    TV.sending = false;
    renderTitleCard();
  }
  if (ok) tvSend(); // picked again while that was saving
}

// Called by socialInit once the app is signed in.
function tvInit() {
  SOCIAL.db.collection('polls').doc(tvId()).onSnapshot((d) => {
    TV.totals = d.data() || null;
    renderTitleCard();
  }, (err) => console.warn('Title vote totals unavailable:', err));
  tvSend();
}
