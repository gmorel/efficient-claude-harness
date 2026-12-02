// Secret patterns for added-line scans. Never log matched values.

export const SECRET_CHECKS = [
  { name: 'AWS access key', re: /AKIA[0-9A-Z]{16}/ },
  { name: 'GitHub token', re: /gh[pousr]_[A-Za-z0-9]{20,}/ },
  { name: 'GitHub PAT', re: /github_pat_[A-Za-z0-9_]{20,}/ },
  { name: 'Anthropic key', re: /sk-ant-[A-Za-z0-9_-]{20,}/ },
  { name: 'OpenAI-style key', re: /sk-[A-Za-z0-9_-]{32,}/ },
  { name: 'Slack token', re: /xox[abp]-[A-Za-z0-9-]{10,}/ },
  { name: 'private key PEM', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  {
    name: 'generic secret',
    re: /(api[_-]?key|secret|token|passwd|password)\s*[:=]\s*['"][^'"\s]{12,}/i,
  },
];

export function secretHit(line) {
  for (const { name, re } of SECRET_CHECKS) {
    if (re.test(line)) return name;
  }
  return null;
}