/* The title vote (title-vote.js). Votes are write-only for every device; this
 * publishes totals and nothing else, so no manager can see how another voted. */
const U = require('./lib/usage-engine');

const isTitleVote = (poll) => /^title-\d{4}$/.test(poll);

async function countTitleVotes(db, poll) {
  if (!isTitleVote(poll)) return;
  const ref = db.collection('polls').doc(poll);
  // A transaction, so two votes at once can't leave the older count on top.
  await db.runTransaction(async (tx) => {
    const votes = await tx.get(ref.collection('votes'));
    tx.set(ref, U.ballotTotals(votes.docs.map((d) => ({ ...d.data(), u: d.data().u?.toMillis?.() || 0 }))));
  });
}

module.exports = { countTitleVotes };
