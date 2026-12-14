<p align="center">
  <img src="screenshots/AlphaFDE_logo.jpg" alt="Alpha-FDE" width="96" />
</p>

# AlphaFDE Studio — Yungu Policy Radar

**Province/municipal policy matching and enterprise-service pipeline for technology parks and incubators.**

English | [中文](README_ZH.md)

Maintained by [Alpha-FDE](https://github.com/Alpha-FDE) · Product site: [alphafde.cn](https://alphafde.cn)

---

## Positioning

Yungu Policy Radar ("云谷政策雷达") turns scattered public policies into an auditable service
pipeline. For a park operator with a small service team it answers two questions:

1. Which current policies, public events, platform rules and park resources fit a given company?
2. Which companies should be contacted first when a filing window is about to close?

The system never files on behalf of a company and never sends messages automatically.
It produces a reviewed draft, and an operator confirms every outbound action.

Data in this repository is **anonymized demo data**. Company profiles are synthetic samples;
policy entries are compiled from public channels. Always verify conditions, amounts and deadlines
against the official document and the acceptance window.

---

## What works today

- **Three-state matching** — `符合` / `待核验` / `排除`, with citation, gap and confirmed source fields.
- **Six radar channels** — government policies, public events, platform rules, Alibaba services, park services and institution services.
- **Five-step SOP** — send → accepted → submitted → in progress → passed, backed by a state machine and an audit log.
- **Dual-benefit view** — `helps_park` / `helps_enterprise` flags and benefit filters on the radar and matching endpoints.
- **JSON HTTP API** — a small native Node server plus a browser-only static mode.

Current boundaries:

- `/api/media_hotspots` returns three built-in demo items. External Allnet/TikHub refresh is not
  wired; the placeholder keys in `.env.example` are not read by the server.
- Seed entries carry `lifecycle_status` metadata, but the radar API currently filters on `urgency`
  only. Expired and superseded entries are demo fixtures, not an automatic lifecycle engine.
- The project is a screening and coordination aid. It does not replace government filing portals
  and does not integrate with outbound messaging.

---

## Quick start

Requirements: Node.js 22.5+ (Node 24 recommended; early 22.x needs `--experimental-sqlite`) and npm 10+.

```bash
git clone https://github.com/Alpha-FDE/yunguserver.git
cd yunguserver
npm ci
npm run build
npm start
```

Open `http://127.0.0.1:8766/`.

Run the full gate:

```bash
npm run verify
```

It type-checks, builds, runs the zero-dependency repository guard (`scripts/verify-repo.mjs`)
and executes the HTTP/service test suite against a temporary database.

### Docker (optional)

```bash
docker compose up -d --build
```

SQLite is persisted in the `radar-data` volume at `/data/alphafde.db`.

### Static mode

Open `index.html` directly, or serve the repository root with any static server. This mode uses
`static_db.js` and browser storage; it loads `sql.js` from a CDN on first use.

---

## API overview

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health probe and record counts |
| GET | `/api/policy_radar?channel=&benefit=` | Radar items by channel and benefit side |
| GET | `/api/policy_match?company_id=` | Matches and SOP state for one company |
| GET | `/api/policy_match_for?radar_id=&benefit=` | Companies eligible for one radar item |
| POST | `/api/sop` | Advance the SOP state machine for a match |
| POST | `/api/confirm` | Record an operator decision; only a confirmed, non-excluded match creates a draft |

`benefit` accepts `park`, `enterprise`, `both` or `all` (omit it or pass `all` to disable filtering).

---

## Environment

`PORT` (default `8766`), `HOST` (default `0.0.0.0`) and `DB_PATH` (default `./alphafde.db`) are read
by the server. The database is created and seeded from `static_db.json` on first boot. Copy
`.env.example` to `.env` for overrides and never commit it.

---

## Project layout

```
src/            HTTP server, services, repositories, SQLite layer
scripts/        Repository guard and maintenance scripts
policies/       Business policy notes (content, not developer instructions)
screenshots/    Product screenshots
logos/          Brand and platform marks
index.html      Browser-only static workspace
```

---

## Data and privacy

- `static_db.json` / `static_db.js` are shipped demo seeds. Company names and contacts are
  synthetic; phone numbers are masked.
- `alphafde.db`, `*.jsonl`, `*.log` and media caches are runtime artifacts, git-ignored and never committed.
- Do not deploy with real company or personal records without a lawful basis and a retention policy.

---

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for the change workflow and [SECURITY.md](SECURITY.md) for
private vulnerability reporting. External product references are collected in
[REFERENCES.md](REFERENCES.md).

---

## License

Apache License 2.0. See [LICENSE](LICENSE).
