# Replayable Recorder

The Chrome extension that records tests for [Replayable](../replayable): use your web app
as usual, point at what should be checked, and save the flow as a test that Replayable can
replay on any computer, on its own runners or in CI.

## Build and load

```bash
npm install
npm run build
```

Then in Chrome: `chrome://extensions` → Developer mode → **Load unpacked** → the `dist`
folder. Sign in from the extension's popup with your Replayable account.

By default the extension talks to a Replayable server on this computer
(`http://localhost:5001` for the API, `http://localhost:3000` for the dashboard). For a
server elsewhere, build with:

```bash
REPLAY_API_URL=https://replayable.your-company.example npm run build
```

The dashboard is expected at the same address. When it has another one, add
`REPLAY_DASHBOARD_URL=https://…` to the same command.

`npm run dev` rebuilds on every change; `npm run package` writes a zip of `dist`.

To try it out, record the practice shop that comes with the server:
<http://localhost:4400/demo>. The dashboard's own pages are never recorded.

## Tests

```bash
npm test
```

Some tests compare files with the server's repository and are skipped when it is not beside this
one (`../replayable`).

## Licence

GNU Affero General Public License v3.0 only (`AGPL-3.0-only`); see `LICENSE`.
Security problems: see `SECURITY.md` in the Replayable repository and report them privately.
