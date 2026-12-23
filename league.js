/* ===========================================================
 * League settings: everything that is about THIS league and not about the app.
 *
 * New league-specific names, links, ids and wording go here, so one day the
 * same app can run another league by swapping this file. (Older settings are
 * still in CONFIG at the top of app.js and the lists in functions/config.js.)
 * Loaded first; no other file is needed to read it.
 * =========================================================== */
const LEAGUE = {
  name: 'Woodson Clan Championship',
  shortName: 'Woodson Clan',
  provider: 'ESPN',

  // The question card on the first screen. One at a time; change `id` to ask
  // again. Answers are saved by team in Firestore polls/{id}/votes.
  //   type 'one'  tap an answer to move on       type 'many'  pick any, then Next
  //   note        adds an optional text box
  poll: {
    id: 'app-2026-12',
    title: 'Help make this app better',
    blurb: 'Three quick questions. Takes 20 seconds.',
    closes: '2027-02-15',
    questions: [
      {
        id: 'espn', type: 'many', q: 'What do you still open ESPN for?',
        options: [['lineup', 'Set my lineup'], ['scores', 'Check scores'], ['waivers', 'Add or drop players'], ['news', 'Player news'], ['trades', 'Trades'], ['habit', 'Just habit'], ['nothing', "I don't"]],
      },
      {
        id: 'fav', type: 'one', q: "What's your favorite thing here?",
        options: [['live', 'Live matchups'], ['newsletter', 'The newsletter'], ['trades', 'Trade tools'], ['research', 'Research and odds'], ['vault', 'Vault and history'], ['wrapped', 'Season Wrapped'], ['alerts', 'Notifications'], ['none', "Haven't found one"]],
      },
      {
        id: 'fix', type: 'many', q: 'What gets in your way?', note: 'Anything else? (optional)',
        options: [['find', "Can't find things"], ['much', 'Too much going on'], ['numbers', "Don't get the numbers"], ['small', 'Text is too small'], ['slow', 'Slow or buggy'], ['forget', 'I forget it exists'], ['nothing', 'Nothing, I like it']],
      },
    ],
  },
};
if (typeof module === 'object' && module.exports) module.exports = LEAGUE;
