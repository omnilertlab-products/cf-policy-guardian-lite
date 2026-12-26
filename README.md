# cf-policy-guardian-lite

**A deterministic allow/deny gate between what an LLM agent *proposes* and what it actually *does* — plus a durable D1 outbox, for Cloudflare Workers.**

[![CI](https://github.com/omnilertlab-products/cf-policy-guardian-lite/actions/workflows/ci.yml/badge.svg)](https://github.com/omnilertlab-products/cf-policy-guardian-lite/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020.svg)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

MIT licensed, zero dependencies, no build step — two files you can read in ten minutes.

## Quick start

```sh
git clone https://github.com/omnilertlab-products/cf-policy-guardian-lite.git
cd cf-policy-guardian-lite
node test.mjs          # Node 18+; prints "cf-policy-guardian-lite tests passed"
```

Then copy `policy_guardian.js` (and `outbox.js` if you want the queue) into
your Worker and import them — there is nothing to install.

## Usage

The problem it solves: an LLM agent that can send email, publish
posts, or create checkout links is one prompt injection away from
doing something expensive or embarrassing. The fix is not a better
prompt — it is a boring, deterministic function between the model's
*proposal* and any real-world *execution*:

```js
import { evaluateProposal, DEFAULT_POLICY } from './policy_guardian.js';
import { ensureOutboxSchema, enqueueJob, claimJobs, completeJob } from './outbox.js';

const policy = { ...DEFAULT_POLICY, approvedUrlHosts: ['example.com'] };

// 1. The model proposes. The guardian decides — same input, same verdict.
const { verdict, reasons } = evaluateProposal(
  { action: 'send_email', payload: { to: 'buyer@example.com' }, spend_cents: 0 },
  policy,
);

// 2. Only ALLOW (or a human-approved REQUIRE_APPROVAL) reaches the outbox.
if (verdict === 'ALLOW') {
  await ensureOutboxSchema(env.DB);
  await enqueueJob(env.DB, {
    jobType: 'send_email',
    payload: { to: 'buyer@example.com' },
    idempotencyKey: 'welcome:buyer@example.com', // safe to retry enqueue
  });
}

// 3. A cron/queue runner claims jobs with a CAS lease and completes
//    them holder-only, so two runners can never double-send.
const jobs = await claimJobs(env.DB, { owner: 'cron-1' });
for (const job of jobs) {
  try {
    await sendEmail(job.payload);
    await completeJob(env.DB, { id: job.id, owner: 'cron-1', ok: true });
  } catch {
    await completeJob(env.DB, { id: job.id, owner: 'cron-1', ok: false });
  }
}
```

## What the guardian checks

- **Action allowlist** — anything not listed is denied outright.
- **Shell-shaped payloads** — command syntax anywhere in the payload
  is an instant deny. A proposal is data, never a command line.
- **URL allowlist** — every URL must be `https` on an approved host.
- **Integer-cents spend cap** — default `$0` autonomous spend; above
  the cap routes to human approval, fractional cents are denied.
- **Rate caps** — per-action hourly ceilings you feed from your store.
- **Approval actions** — some actions always need a human.

Every verdict returns machine-readable `reasons`, so you can log,
audit, and alert on exactly why an action was blocked.

## What the outbox gives you

- Idempotent enqueue (`idempotency_key` is unique).
- Compare-and-swap lease claiming — exactly one runner wins a job.
- Holder-only completion — a runner that lost its lease cannot
  overwrite the winner's result.
- Exponential backoff and dead-lettering after `maxAttempts`.

## Why not just a better system prompt?

| | Prompt rules | LLM-as-judge | **Policy Guardian** |
|---|---|---|---|
| Same input → same verdict | ❌ | ❌ | ✅ |
| Can be talked out of a rule by injected text | yes | sometimes | no — rules are code, not prompts |
| Extra model call / latency / cost | none | yes | none |
| Machine-readable reasons for audit | ❌ | free text | ✅ |
| Human-approval routing for spend | manual | manual | ✅ built in |

A guardian does not replace good prompts — it is the last, boring line that
holds when the prompt does not.

## Run the tests

```sh
node test.mjs
```

## Roadmap (ideas, not promises)

- More worked examples (Queues consumer, Durable Object runner)
- Optional per-recipient rate caps
- TypeScript type declarations

Have a check you want? [Open an issue](https://github.com/omnilertlab-products/cf-policy-guardian-lite/issues/new/choose).

## Contributing

PRs welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Security bypasses:
please report privately via [SECURITY.md](SECURITY.md).

## Want the full system?

This Lite sample is the authorization core of the system we run in
production. The full **Cloudflare-Native Multi-Agent Control Plane
Starter Kit ($39, one-time)** adds the complete Worker: multi-agent
RBAC with per-agent credentials, owner approval inbox, integer-cents
profit ledger, Polar checkout/webhook handling with exactly-once
processing, CEO/Board orchestration scripts, D1 migrations, a mobile
Mission Control dashboard, and the full test suite.

**[Get the full Starter Kit on Polar](https://buy.polar.sh/polar_cl_QA0s1sesFnQPglPuXUgeLh0yPQDtsMLrTfv4L1VxzOf)**

## License

MIT — see [LICENSE](LICENSE). Built by [OmniLertLab](https://omnilert.tech).
