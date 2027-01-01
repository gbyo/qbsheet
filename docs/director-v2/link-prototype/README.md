# Link prototype

A throwaway test of one question: can Scorer, opened from `https://qbsheet.com`, talk straight to a
program on the same network with no server in between and no trusted certificate? Results are in
[section 6.2 of the spec](../SPEC.md#62-routes). Do not build on this code.

```sh
cargo build --release
./target/release/qbsheet-link-prototype <your LAN IP>   # writes state/info.json
```

Then, in a browser console on any HTTPS page, paste `client.js` and run
`await qbs.run('rtc', <contents of state/info.json>, 'test1', 40)`. Use `'wt'` for WebTransport.

`node crash-test.mjs <your LAN IP>` needs the repository's npm packages, Chrome and a running server. It
kills and restarts the server twice while 60 rooms send events, then checks every saved log.

Shortcuts taken: one fixed pairing code, IPv4 only, no message splitting, and the outbox is in memory.
