/* ===========================================================
 * Usage counts and the quick poll.
 *
 * track('screen', 'vault-records') / track('action', 'offer_sent') add one to
 * today's record for this device. Records wait in localStorage and are saved to
 * Firestore usage/{uid}_{day} a few seconds later and when the app is hidden,
 * so counting never slows a tap down. Only the server reads them back
 * (functions/usage.js builds the daily report).
 *
 * What is counted, and the off switch, are described in privacy.html. Keep
 * that page in step with this file.
 *
 * Off when: the person turned it off in Settings, Firebase is off, no team is
 * picked yet (counts wait until one is), or the app runs from a developer's
 * computer (localStorage.usageDebug = '1' logs instead of saving there).
 * =========================================================== */
const USAGE = { timer: null, hiddenAt: 0, lastScreen: null };
const USAGE_KEY = 'usage:days';
const USAGE_OFF = 'usageOff';
const USAGE_AWAY = 30 * 60e3; // back after this long counts as a new open
const usageLocal = () => /^(localhost|127\.|\[?::1)/.test(location.hostname) || location.hostname === '';

function usageRead(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function usageWrite(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* storage full or blocked */ }
}

const usageOn = () => usageRead(USAGE_OFF, 0) !== 1;
function usageSet(on) {
  usageWrite(USAGE_OFF, on ? 0 : 1);
  if (!on) { clearTimeout(USAGE.timer); usageWrite(USAGE_KEY, {}); }
}

function track(kind, key) {
  if (!usageOn()) return;
  if (kind === 'screen') {
    if (USAGE.lastScreen === key) return; // a redraw, not a visit
    USAGE.lastScreen = key;
  }
  const day = UsageEngine.dayOf(new Date());
  const days = usageRead(USAGE_KEY, {});
  days[day] = { ...UsageEngine.bump(days[day], kind, key), dirty: 1 };
  usageWrite(USAGE_KEY, days);
  clearTimeout(USAGE.timer);
  USAGE.timer = setTimeout(usageFlush, 4000);
}

async function usageFlush() {
  if (!usageOn() || typeof SOCIAL === 'undefined' || state.myTeamId == null) return;
  const days = usageRead(USAGE_KEY, {});
  const waiting = Object.keys(days).filter((d) => days[d].dirty);
  if (!waiting.length) return;
  if (usageLocal()) {
    if (usageRead('usageDebug', 0)) console.log('usage (not saved here)', JSON.stringify(days));
    return;
  }
  if (!SOCIAL.ready) return; // still signing in; the next tap or visit retries
  const ua = navigator.userAgent;
  try {
    for (const day of waiting) {
      const { o, n, s, a } = days[day];
      await SOCIAL.db.collection('usage').doc(`${SOCIAL.uid}_${day}`).set({
        uid: SOCIAL.uid, t: state.myTeamId, day, o, n, s, a,
        v: BUILD_ID,
        p: /iPhone|iPad|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : 'desktop',
        m: document.documentElement.getAttribute('data-density') || 'classic',
        u: firebase.firestore.FieldValue.serverTimestamp(),
      });
      // Taps made while that was saving keep the day marked for another save.
      const now = usageRead(USAGE_KEY, {});
      if (now[day] && JSON.stringify({ ...now[day], dirty: 1 }) === JSON.stringify({ ...days[day], dirty: 1 })) now[day].dirty = 0;
      const today = UsageEngine.dayOf(new Date());
      Object.keys(now).forEach((d) => { if (d !== today && !now[d].dirty) delete now[d]; });
      usageWrite(USAGE_KEY, now);
    }
  } catch (err) {
    console.warn('Usage save failed:', err);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    USAGE.hiddenAt = Date.now();
    clearTimeout(USAGE.timer);
    usageFlush();
  } else if (USAGE.hiddenAt && Date.now() - USAGE.hiddenAt > USAGE_AWAY) {
    track('open');
  }
});

// Links and buttons can name their own action: data-track="fix_espn".
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-track]');
  if (el) track('action', el.dataset.track);
}, true);

/* ----------------------- Quick poll ----------------------- */

const POLL = { step: 0, answers: {}, note: '', busy: false };
const POLL_KEY = 'poll:';   // + poll id → 'done' | ms to stay hidden until
const POLL_SNOOZE = 3 * 86400e3;

function pollWaiting() {
  const p = LEAGUE.poll;
  if (!p || typeof SOCIAL === 'undefined' || !SOCIAL.on || state.myTeamId == null) return false;
  if (UsageEngine.dayOf(new Date()) > p.closes) return false;
  const seen = usageRead(POLL_KEY + p.id, 0);
  return seen !== 'done' && !(Number(seen) > Date.now());
}

function renderPollCard() {
  const el = $('#poll-card');
  if (!el) return;
  el.hidden = !pollWaiting();
  if (el.hidden) { el.innerHTML = ''; return; }
  const p = LEAGUE.poll;
  if (!POLL.step) {
    el.innerHTML = `
      <div class="poll-head"><h3>${escapeHtml(p.title)}</h3><p>${escapeHtml(p.blurb)}</p></div>
      <div class="poll-actions">
        <button type="button" class="btn-ghost" data-poll="later">Not now</button>
        <button type="button" class="btn-primary" data-poll="start">Start</button>
      </div>`;
    return;
  }
  const q = p.questions[POLL.step - 1];
  const picked = POLL.answers[q.id] || [];
  const last = POLL.step === p.questions.length;
  el.innerHTML = `
    <div class="poll-step">Question ${POLL.step} of ${p.questions.length}</div>
    <h3 class="poll-q">${escapeHtml(q.q)}</h3>
    ${q.type === 'many' ? '<p class="poll-hint">Pick any that fit.</p>' : ''}
    <div class="poll-options">
      ${q.options.map(([id, label]) => `<button type="button" class="poll-opt ${picked.includes(id) ? 'on' : ''}" aria-pressed="${picked.includes(id)}" data-poll-opt="${id}">${escapeHtml(label)}</button>`).join('')}
    </div>
    ${q.note ? `<textarea id="poll-note" class="poll-note" rows="2" maxlength="300" placeholder="${escapeHtml(q.note)}" aria-label="${escapeHtml(q.note)}">${escapeHtml(POLL.note)}</textarea>` : ''}
    <div class="poll-actions">
      <button type="button" class="btn-ghost" data-poll="back">Back</button>
      ${q.type === 'many' || last ? `<button type="button" class="btn-primary" data-poll="next" ${POLL.busy || (!picked.length && !POLL.note) ? 'disabled' : ''}>${last ? (POLL.busy ? 'Sending…' : 'Send') : 'Next'}</button>` : ''}
    </div>
    ${last ? '<p class="poll-hint">The commissioner sees answers by team.</p>' : ''}`;
}

async function pollSend() {
  if (POLL.busy) return;
  const p = LEAGUE.poll;
  POLL.busy = true;
  renderPollCard();
  try {
    if (usageLocal()) console.log('poll (not saved here)', JSON.stringify({ a: POLL.answers, x: POLL.note }));
    else {
      if (!SOCIAL.ready) throw new Error('Not signed in yet');
      await SOCIAL.db.collection('polls').doc(p.id).collection('votes').doc(SOCIAL.uid).set({
        uid: SOCIAL.uid, t: state.myTeamId, a: POLL.answers, x: POLL.note.trim().slice(0, 300),
        u: firebase.firestore.FieldValue.serverTimestamp(),
      });
    }
    usageWrite(POLL_KEY + p.id, 'done');
    track('action', 'poll_sent');
    toast('Thanks! That helps.', 'success');
  } catch (err) {
    console.error('Poll failed:', err);
    toast('That did not send. Try again in a second.', 'error');
  } finally {
    POLL.busy = false;
    renderPollCard();
  }
}

document.addEventListener('click', (e) => {
  const opt = e.target.closest('[data-poll-opt]');
  const act = e.target.closest('[data-poll]')?.dataset.poll;
  if (!opt && !act) return;
  const p = LEAGUE.poll;
  const q = p.questions[POLL.step - 1];
  if (opt) {
    const id = opt.dataset.pollOpt;
    const had = POLL.answers[q.id] || [];
    POLL.answers[q.id] = q.type === 'one' ? [id] : had.includes(id) ? had.filter((x) => x !== id) : [...had, id];
    if (q.type === 'one' && POLL.step < p.questions.length) POLL.step++;
  } else if (act === 'start') POLL.step = 1;
  else if (act === 'back') POLL.step--;
  else if (act === 'later') { usageWrite(POLL_KEY + p.id, Date.now() + POLL_SNOOZE); toast("No problem. We'll ask again in a few days."); }
  else if (act === 'next') {
    if (POLL.step === p.questions.length) { pollSend(); return; }
    POLL.step++;
  }
  renderPollCard();
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'poll-note') return;
  POLL.note = e.target.value;
  const send = $('#poll-card [data-poll="next"]');
  if (send) send.disabled = !POLL.note && !(POLL.answers[LEAGUE.poll.questions[POLL.step - 1].id] || []).length;
});
