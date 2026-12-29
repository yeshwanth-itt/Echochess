# Shapeshift Chess

A chess-inspired game where every capture transforms your piece. The start menu offers two modes: **Play the bot** (pick your side and a difficulty) and **Pass & play** (two players taking turns on one device). Choose a time control, press **Start a new game**, and the board opens; **← Menu** returns to the start screen.

Online room play (create/join with a code) is turned off for this release, so the game makes no network requests and runs as static files. The server endpoints and client code remain in place; set `ONLINE_ENABLED` to `true` in `public/app.js` to re-enable it.

Fonts (DM Sans and DM Serif Display) are bundled in `public/fonts/` under the SIL Open Font License, so the game loads nothing from third-party servers.

## Bot difficulty

The bot has three levels; the last choice is remembered in the browser. At every level the bot takes about a second per move so it feels like it is thinking (Hard may take up to 1.5 seconds). The pause is shorter when the bot's clock is low.

- **Easy** – mostly plays random moves and only sometimes grabs the best capture, so a new player should win.
- **Medium** – looks two moves ahead (plus all follow-up captures) and sometimes picks a slightly weaker move, so it gives good competition without being perfect.
- **Hard** – an iterative-deepening alpha-beta search with capture quiescence, a transposition table, and repetition/80-move awareness. It thinks for up to 1.5 seconds per move (less when its clock is low) in a Web Worker so the page stays responsive. In tests it beats Medium and Easy consistently. It is designed to be extremely hard to beat, but no search-based bot can be proven unbeatable.

## Sound

Sounds are generated in the browser with the Web Audio API, so there are no audio files to load. There are separate sounds for button clicks, selecting a piece, your moves and your opponent's moves, a capture (a hit followed by a shimmer for the transformation), promotion, the start of a match, a win, a loss and a draw. Your clock ticks each second for its last 10 seconds. The tutorial uses the same move sounds and plays a chime when a lesson is solved. The speaker button in the top bar mutes all sound, and the choice is remembered in the browser.

## Run locally

Requires Node.js 20 or newer. No packages need to be installed.

```text
npm start
```

Open `http://localhost:3000`. Run tests with `npm test` (on Windows PowerShell, use `npm.cmd start` and `npm.cmd test` if script execution is disabled).

## Publish to GitLab Pages

The bot and pass & play modes run entirely in the browser, so the `public/` folder can be hosted as a static site. [.gitlab-ci.yml](.gitlab-ci.yml) runs the tests and then publishes `public/` to GitLab Pages on every push to the default branch. Asset paths are relative, so the site works from a project subpath such as `https://<user>.gitlab.io/<project>/`. Online rooms need the Node server and won't work on GitLab Pages.

Browsers may cache files for a few minutes. When you change `style.css`, `theme.css` or `app.js`, bump the `?v=` number on their links in `public/index.html` so players get the new version immediately.

## Publish to GitHub Pages

[.github/workflows/pages.yml](.github/workflows/pages.yml) runs the tests and deploys `public/` to GitHub Pages on every push to `main`. On a free GitHub plan the repository must be public. In the repository settings, open **Pages** and set **Source** to **GitHub Actions**. The site is served at `https://<user>.github.io/<repo>/`.

## Rules in this prototype

This is a playable interpretation of the supplied 6×6 setup, not a claim of exact parity with the original game's duel rules. Each new match shuffles a back rank containing a queen, a rook, a knight, and three randomly chosen bishops, rooks, or knights. Both players receive the identical formation in the same columns on opposite ends, with six pawns in front. Two impassable squares are placed independently at random within the two middle rows; they may or may not be adjacent. Online rooms generate the setup once on the server and share it with both players. White moves first; pieces move as in chess, except pawns move one square forward only. Capturing transforms the attacker into the captured piece's type, retaining its color, and a short burst of confetti pops from the square where it happens. A pawn that reaches the far rank becomes a queen. Capture all opposing pieces or leave the opponent without a legal move to win. A badge beside each player's name shows how many of their 12 pieces are left (for example `9/12`), turning red at three or fewer. Threefold repetition or 80 half-moves without a capture or pawn move is a draw. There are no kings, check, castling, or en passant.

Desktop layouts (900px wide and up) fit the viewport, with only the move log scrolling as it grows. Smaller screens retain normal page scrolling. On screens 1000px and wider, the start menu shows a small stick-figure brawl along the bottom of the page on each side of the match panel. Two fighters with chess-piece heads drop in from above and trade punches and kicks. The winner then consumes the loser, which unravels into threads, and its head turns into the captured piece. They pause while the tab or menu is hidden and stay still for users who prefer reduced motion. At the end of a match, a compact dialog shows the result, reason, opponent, side, moves, captures, and remaining pieces. Start a fresh bot match from the dialog, or create/join a new online room.

Each player has a chess clock: choose **3**, **5**, or **8 minutes** per player (default 5). The clocks start after White's first move. The running clock is highlighted and turns red under 30 seconds, and a player whose clock reaches zero loses ("Ran out of time"). In online rooms the creator's time control applies to both players, and the server tracks the clocks and ends the match on timeout.

**How to play** opens an interactive tutorial. It has four 4×4 puzzle lessons — Goal, Transformation, Barriers, and Promotion — where the player captures every black piece. **Show me** plays the solution, ↻ restarts a lesson, and solving it unlocks **Next** (or **Play** on the last lesson).

A player's first bot match is a **guided game** that teaches the whole game from the first move to a win. An animated hand points at the piece to tap and then the square to move to, on every move, and a coach bar under the board explains each step: captures, what each piece turns into, and how many enemy pieces are left. The guided game has no clock. The bot plays a "teaching" game: it avoids captures where it can and steps into the player's reach, so a player who follows the hand wins by capturing every piece in about 13 moves. Each transforming capture shows a short "Shapeshift!" note, and the win screen says "You won your first game!". If the player makes their own move, the guide adapts to the new position. **Skip guide** ends it at any time. After the guided game ends or is skipped, later matches are normal (remembered in the browser).

## Online hosting and Poki

The Node server serves the game and validates room moves. Set the `PORT` environment variable on a Node host, and serve it over HTTPS in production. Room state is in memory: it is lost on restart, is not shared across server instances, and inactive rooms expire after two hours. This is a prototype, not a production matchmaking service; before a public launch, add persistent/shared storage, reconnect support, rate limiting, monitoring, and an abuse-resilient hosting setup.

Poki distribution still requires a developer agreement, a review of naming/IP and assets, SDK integration and platform QA. The game is not yet integrated with the Poki SDK or deployed. If Poki hosts only static game files, deploy the multiplayer service separately and configure an HTTPS API endpoint and appropriate CORS policy, or adapt multiplayer to [Poki Netlib](https://developers.poki.com/guide/netlib). Check Poki's current requirements and its web-exclusivity terms before publishing.
