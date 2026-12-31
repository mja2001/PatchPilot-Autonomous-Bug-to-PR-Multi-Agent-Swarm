# PatchPilot — Autonomous Bug-to-PR Multi-Agent Swarm

PatchPilot is a web command center for turning an open GitHub Python bug issue into a proposed patch, isolated test verification, and a human-reviewed draft pull request.

## Implemented workflow

1. **Triage** pins the default branch commit, reads the issue, and selects up to eight Python files.
2. **Patch** generates replacement source files plus `tests/test_patchpilot_regression.py` using Lovable AI.
3. **Human approval** is mandatory before any GitHub write. The UI exposes every proposed file and warns about GitHub Actions charges.
4. **Ship** creates a uniquely named branch and draft PR, never modifying or merging the default branch.
5. **Verify** runs GitHub Actions: a non-root Docker container with networking disabled, dropped capabilities, CPU/memory limits, no repository credentials, and a read-only source mount. The baseline must fail with a test assertion, and the complete patched pytest suite must pass.
6. Failed verification can be revised at most three times. Every revision requires new approval. Previous drafts stay available for human review.

Private run history and traces live in Lovable Cloud. The activity panel consumes authenticated server-sent events. A run with an ambiguous publishing outcome is not automatically replayed; the operator must inspect GitHub.

## Supported scope

- Small pure-Python repositories (up to 4 MB reported by GitHub), at most 2,000 tree entries.
- Python 3.12 standard library and pytest 8.3.5, without new dependencies or external services.
- Source files under 50 KB; at most eight files in a proposal.
- Open issues, not PRs; the connected account needs repository write access and GitHub Actions/workflow permissions.
- Operator access is granted by the project owner, not self-assigned. Other signed-in accounts cannot use the shared GitHub connection.

## Run locally

```sh
bun install
bun run dev
bun run test --maxWorkers=2
```

The app uses TanStack Start, React, TypeScript, Tailwind CSS, Lovable Cloud, Lovable AI Gateway, and the workspace GitHub connector. The deployment target is the Lovable-supported server runtime; do not execute repository code on the app server.

## Configuration

Cloud-generated browser configuration is public. Private server credentials must be configured with Lovable Project Settings → Secrets and must never be committed. The connected GitHub account is accessed only through Lovable's connector gateway using the injected `GITHUB_API_KEY` and `LOVABLE_API_KEY`. AI calls use `@lovable.dev/ai-gateway` with `openai/gpt-6-astra`.

Apply the included migrations through Lovable before running against a different Cloud environment. After signing in, the owner must grant the `operator` role in `public.user_roles` to the intended account. No public endpoint or sign-up flow grants this role.

## Verification record

Automated guardrail tests and desktop/mobile browser checks cover URL validation, patch restrictions, the three-attempt cap, status decisions, isolation settings, sign-in prompts, operator controls, AI-sharing consent, and sign-out hygiene. GitHub credential access was checked. A real repository write and a completed GitHub Actions run are still required to establish end-to-end bug-to-PR verification; no completed run is fabricated in the interface or documentation.

## Submission integrity

The original Devpost edit page requires its owner's Devpost session. This repository does not edit Devpost or claim that submission changes have been saved. Describe implemented features separately from externally verified runs.
