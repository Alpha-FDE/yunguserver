# Contributing

## Workflow

1. Fork the repository and create a topic branch.
2. Keep changes focused and explain the motivation in the pull request.
3. Run `npm run verify` before opening the pull request. CI runs the same command:
   type-check, build, repository guard and tests.
4. The repository guard rejects runtime artifacts, secret-like strings and unmasked phone numbers.

## Code and data

- TypeScript `strict`; keep production `dependencies` empty and put tooling in `devDependencies`.
- Put business rules in `src/services/`; keep `src/server.ts` a thin HTTP layer.
- Follow `src/services/sopStateMachine.ts` for SOP transitions and add contract tests with behavior changes.
- Company records must be synthetic or fully anonymized; mask phone numbers.
- Policy entries must quote an official document number or a verifiable public source.
- Do not add screenshots or logs containing real names, phone numbers, emails or account IDs.

## Commit messages

Use a short imperative subject and a body explaining the reason for the change.
