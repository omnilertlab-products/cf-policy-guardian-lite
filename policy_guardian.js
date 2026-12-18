// cf-policy-guardian-lite — deterministic authorization for AI-agent
// actions on Cloudflare Workers. MIT licensed; see README.md.
//
// The idea: an LLM may *propose* actions, but a small deterministic
// function decides whether each proposal may execute. No model call,
// no network, no ambient authority — the same proposal always gets
// the same verdict, and every verdict carries machine-readable
// reasons you can log and audit.
//
//   const verdict = evaluateProposal(proposal, policy);
//   // { verdict: 'ALLOW' | 'DENY' | 'REQUIRE_APPROVAL', reasons: [...] }

export const DEFAULT_POLICY = Object.freeze({
  // Only these action types may ever execute.
  allowedActions: ['send_email', 'create_checkout', 'publish_post', 'enqueue_job'],
  // Actions that always need a human, however harmless they look.
  approvalActions: ['create_checkout'],
  // Hard spend ceiling per action, integer cents. 0 = no autonomous spend.
  maxSpendCents: 0,
  // URLs in a proposal must be on one of these hosts (exact or subdomain).
  approvedUrlHosts: [],
  // Per-action rate cap per rolling window (enforced by your store;
  // the guardian only checks the count you pass in proposal.rate).
  rateCaps: { send_email: 20, publish_post: 5 },
});

const SHELL_PATTERN =
  /(\$\(|`[^`]*`|\b(?:rm|curl|wget|bash|sh|sudo|chmod|eval|exec|spawn)\b|&&|\|\||;\s*\w)/i;

function collectStrings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
  else if (value && typeof value === 'object') {
    Object.values(value).forEach((v) => collectStrings(v, out));
  }
  return out;
}

function hostApproved(host, approved) {
  return approved.some((h) => host === h || host.endsWith(`.${h}`));
}

export function evaluateProposal(proposal = {}, policy = DEFAULT_POLICY) {
  const reasons = [];
  const deny = (code) => reasons.push({ code, severity: 'deny' });
  const approve = (code) => reasons.push({ code, severity: 'approval' });

  const action = String(proposal.action || '');
  if (!policy.allowedActions.includes(action)) deny('action_not_allowlisted');

  // Shell / command shapes anywhere in the payload are an instant deny:
  // an agent proposal is data, never a command line.
  for (const text of collectStrings(proposal.payload ?? {})) {
    if (SHELL_PATTERN.test(text)) { deny('shell_shaped_payload'); break; }
  }

  // Every URL must be https on an approved host.
  for (const text of collectStrings(proposal.payload ?? {})) {
    for (const match of text.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
      let url;
      try { url = new URL(match[0]); } catch { deny('malformed_url'); continue; }
      if (url.protocol !== 'https:') deny('non_https_url');
      else if (!hostApproved(url.hostname, policy.approvedUrlHosts)) {
        deny('unapproved_url_host');
      }
    }
  }

  // Money is integer cents; anything above the cap needs a human,
  // and a negative or fractional amount is malformed, not creative.
  const spend = proposal.spend_cents ?? 0;
  if (!Number.isInteger(spend) || spend < 0) deny('invalid_spend_cents');
  else if (spend > policy.maxSpendCents) approve('spend_above_cap');

  const cap = policy.rateCaps?.[action];
  if (cap != null && Number(proposal.rate?.count_last_hour ?? 0) >= cap) {
    deny('rate_cap_reached');
  }

  if (policy.approvalActions.includes(action)) approve('action_requires_approval');

  const verdict = reasons.some((r) => r.severity === 'deny')
    ? 'DENY'
    : reasons.length ? 'REQUIRE_APPROVAL' : 'ALLOW';
  return { verdict, reasons };
}
