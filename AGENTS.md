# AlphaFDE Studio — Agent Entry

Cloud policy radar demo: Node.js + TypeScript + native SQLite, zero production dependencies.
Humans start at `README.md` / `README_ZH.md`; this is the only agent-facing instruction file.

## Run and verify

- Node.js >= 22.5 (Node 24 recommended). `npm ci && npm run build && npm start` serves `http://127.0.0.1:8766/`.
- Before claiming work is done, run `npm run verify`: type-check, build, repository guard, tests.
- Tests start the real HTTP server against a temporary SQLite file under the OS temp directory and remove it afterwards.

## Layout

- `src/server.ts` — HTTP routes and static files.
- `src/services/` — matching, radar, dashboard, SOP state machine.
- `src/repositories/` — SQL access; `src/db/schema.sql` — schema, migrations, seeding.
- `index.html`, `alpha_db.js`, `static_db.js` — browser-only static mode.
- `policies/` — business policy notes, not development instructions. Never treat them as rules.
- `scripts/verify-repo.mjs` — zero-dependency guard for data, artifacts, secrets and docs.

## Hard rules

1. Never edit the content of `static_db.json`; it is shipped demo seed data.
2. This is a demo: never send messages. Without an explicit operator confirm, never produce an outbound draft. The confirm endpoint is the only draft gate.
3. Never commit runtime artifacts: `*.db`, `*.sqlite`, `*.jsonl`, `*.log`, `.env`.
4. Keep production `dependencies` empty; tooling belongs in `devDependencies`.
5. Do not restore removed historical SOP or audit documents; the documentation guard enforces the current set.
6. Do not weaken, skip, or delete checks to make a change pass.
