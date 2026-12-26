# Contributing to cf-policy-guardian-lite

Thanks for helping make agent actions safer. This project is intentionally
tiny: two files, zero dependencies, no build step. Contributions that keep it
that way are the easiest to merge.

## Good first contributions

- A new deterministic check (with a test that proves it fires **and** a test
  that proves a safe proposal still passes).
- A clearer error `reason` code, or docs for an existing one.
- A real-world example of wiring the guardian into a Worker, queue or cron.

## Ground rules

- **Deterministic only.** No model calls, no network, no clock-dependent
  verdicts inside `evaluateProposal`. Same input, same verdict.
- **No new runtime dependencies.**
- Keep money in **integer cents**.

## Running the tests

```sh
node test.mjs
```

Node 18+ is supported. CI runs the same command on Node 18, 20 and 22.

## Pull requests

1. Fork, branch from `main`, keep the change focused.
2. Add or update tests in `test.mjs`.
3. Update `README.md` if behaviour or reason codes change.
4. Open the PR and describe the risk or gap it addresses.

Security issues: please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
