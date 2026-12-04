# Birthday Bonanza

A browser-based trivia and prize-wheel party game. Open `index.html` from an HTTPS origin (such as GitHub Pages) or localhost in a browser supporting the Web Locks API. No third-party relay is required.

## Host and display

- Open the game normally to host. Only one tab in the same browser profile can host a given game at a time. If a second tab opens the game, it follows read-only; reload that tab after closing the host to take over.
- In the host's **Setup → Local display**, open a read-only window. Move that window to another monitor or mirror it to a TV. It follows the host's saved scores and case reveals in the same browser profile; opening its URL on a separate device does not connect it.
- Existing browser-local saves are retained, including saves opened from an old game URL in the browser that hosted them. Old live links no longer fetch or publish anything from the public relay. Without a host lock the app stays read-only.
- **Export setup** downloads the currently entered draft without applying it to the game. Use **Save setup** when you intend to apply it. Keep any actual surprise prizes in local setup, not in source control.

## Regression checks

Run `node --test tests/local-game.test.cjs` (Node.js 20+). The tests cover only-one-host behavior and viewer updates with a mocked storage/lock API, draft-only export, native briefcase buttons, and no relay calls.
