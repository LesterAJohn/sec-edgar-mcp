# Security Policy

## Supported Versions

Security fixes are applied to the `main` branch. This repository was
generated from the
[skeleton-mcp](https://github.com/LesterAJohn/skeleton-mcp) reference
architecture in standalone mode; fixes to inherited components should be
ported from the skeleton's `main` branch when applicable.

## Reporting a Vulnerability

Please do not open public issues for security vulnerabilities.

Report vulnerabilities privately using GitHub private vulnerability
reporting on this repository (Security tab → "Report a vulnerability").
Include:

- A description of the issue and the affected component (for example
  HTTP auth, OAuth introspection, Vault handling, agent worker,
  scheduling, or a workspace package).
- Reproduction steps or a proof of concept.
- The commit or version examined.

You should receive an acknowledgment within 7 days. Please allow a
reasonable disclosure window for a fix before any public discussion.

## Scope Notes

- This repository is an executable starter, not a hardened production
  deployment. Placeholder credentials in compose manifests (for example
  `VAULT_TOKEN=root`) are documented development values, not
  vulnerabilities.
- Deployment hardening expectations (TLS, Vault policies, credential
  replacement) are documented in the README and are the deployer's
  responsibility.
- Vulnerabilities in inherited skeleton components should also be
  reported to the upstream
  [skeleton-mcp](https://github.com/LesterAJohn/skeleton-mcp) repository
  when the root cause is in the skeleton; report SEC EDGAR
  adapter/tooling issues here.
