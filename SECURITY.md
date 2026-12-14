# Security Policy

## Supported versions

The `main` branch is the supported line. Security fixes are applied there first.

## Reporting a vulnerability

Report vulnerabilities privately through this repository's GitHub Security Advisories tab.
Do not open a public issue for a security report.

Please include the affected endpoint or file, reproduction steps, the impact you believe is
possible, and any suggested fix. We aim to acknowledge reports within five working days.

## Scope

In scope: the HTTP server and static-file handling in `src/`, the SQLite layer and repositories,
and the browser workspace (`index.html`, `src/client/`).

Out of scope: the synthetic demo seed data, third-party products, and issues that require a
compromised host or an already-exported `.env`.

## Data handling

This repository ships synthetic demo data only. Do not deploy it with real enterprise or personal
records unless you have a lawful basis and a retention policy.
