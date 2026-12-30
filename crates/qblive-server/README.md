# qblive-server

Hosting-neutral QBLive v1 rules that Director's local mode shares with the other
backends. It does not run a server.

- `protocol`: publication-id validation, protocol version, bounds mirrored
  from `packages/qblive-protocol`, section extraction, capability profiles,
  manifest endpoints, WebSocket frames.
- `replay`: cursor parsing, limit clamping, resync calculation.

See `docs/QBLIVE_SERVER_CONTRACT.md` for the normative route, lifecycle,
and durability contracts.
