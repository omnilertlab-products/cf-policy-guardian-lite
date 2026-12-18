# cf-policy-guardian-lite

A tiny, deterministic **Policy Guardian** for AI agents running on
Cloudflare Workers, plus a minimal durable **D1 outbox** pattern.
MIT licensed, zero dependencies, no build step.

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

## Run the tests

```sh
node test.mjs
```

## Want the full system?

This Lite sample is the authorization core of the system we run in
production. The full **Cloudflare-Native Multi-Agent Control Plane
Starter Kit ($39, one-time)** adds the complete Worker: multi-agent
RBAC with per-agent credentials, owner approval inbox, integer-cents
profit ledger, Polar checkout/webhook handling with exactly-once
processing, CEO/Board orchestration scripts, D1 migrations, a mobile
Mission Control dashboard, and the full test suite.

**[Get the full Starter Kit on Polar](https://buy.polar.sh/polar_cl_QA0s1sesFnQPglPuXUgeLh0yPQDtsMLrTfv4L1VxzOf)**

Built by [OmniLertLab](https://omnilert.tech). Issues and PRs welcome.
