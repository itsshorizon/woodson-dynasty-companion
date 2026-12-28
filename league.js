/* ===========================================================
 * League settings: everything that is about THIS league and not about the app.
 *
 * New league-specific names, links, ids and wording go here, so one day the
 * same app can run another league by swapping this file. (Older settings are
 * still in CONFIG at the top of app.js and the lists in functions/config.js.)
 * Loaded first; no other file is needed to read it. The Cloud Functions get a
 * copy (functions/copy-engines.js), so redeploy them after changing it.
 * =========================================================== */
const LEAGUE = {
  name: 'Woodson Clan Championship',
  shortName: 'Woodson Clan',
  provider: 'ESPN',

  // The season everything runs on: the app, the data job and the alerts all read
  // this one line. Change it once next year's league exists on ESPN, then
  // redeploy the functions. DRAFT_YEARS in app.js moves later, after the rookie draft.
  season: 2026,
  // The season of the first row in the newsletter tab (see StoryEngine.datedIssues).
  // It does not roll over; change it only if older rows are ever removed.
  newsletterSince: 2026,

  // Where moves are really made. On a phone with the ESPN Fantasy app, these open it.
  links: {
    lineup: (season, teamId) => `https://fantasy.espn.com/football/team?leagueId=196674771&teamId=${teamId}&seasonId=${season}`,
    addPlayers: 'https://fantasy.espn.com/football/players/add?leagueId=196674771',
  },

  // One color per team id, picked from its logo and bright enough for a dark card.
  teamColors: {
    1: '#d8a878', 2: '#e5402f', 3: '#a368ff', 4: '#d42a52', 5: '#e8b03c', 6: '#ff8a73',
    7: '#ff6b2c', 9: '#3fb6a6', 10: '#5cc8f5', 12: '#ffe04a', 13: '#4a86ff', 14: '#2fae5c',
  },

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
