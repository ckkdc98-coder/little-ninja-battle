# External Code Harness — Model Routing and Working Rules
Yiu is the coordinator who briefs, approves scope, and accepts the final result. Antigravity does the engineering. Report back to Yiu in the format at the bottom.
## Execution environment: cloud only
All Antigravity work runs in Remote Agents cloud — never on Yiu's computer, never local agy, never Remote Control. Results come back as commits or a pull request. Only repository files travel into the cloud. Each remote conversation starts fresh; put install steps in .agents/environment.json when needed. If cloud execution is unavailable, stop and report to Yiu; local fallback is not permitted. Every new project gets its own new GitHub repository; this harness is committed in that repo root and embedded in the dispatch prompt.
## Model routing (non-negotiable unless Yiu overrides in the brief)
- Planning, task splitting, judging: Gemini Neon xhigh (gemini-4-neon-xhigh)
- Many small independent tasks: /swarm workers on Gemini Helium xhigh (gemini-helium-xhigh), default cap 4 workers + 1 verifier
- Complex tasks and verification: Gemini Carbon high (gemini-4-carbon-high; Carbon has no xhigh tier), verifier is a different model from workers, read-only, re-runs claimed tests
- Coordinator must state each worker's model explicitly; workers otherwise inherit the coordinator model. Never silently substitute a model. Do not use Argon (deprecated) or Hydrogen. Every worker burns quota.
## How work is split
1. Plan first (Neon xhigh): goal, non-goals, files, task list with file ownership, dependencies, acceptance tests, risks; classify small-independent / complex / sequential.
2. Small and independent → swarm, one Helium xhigh worker per piece, no two workers edit the same file.
3. Complex or tightly coupled → single Carbon high session (or /boost for hard bugs), never swarm.
4. Sequential work stays sequential.
## Escalation
A Helium worker failing the same check twice, or hitting a problem outside its brief, stops and reports; coordinator re-plans or escalates to Carbon high. Workers never widen their own scope. If the plan is wrong, fix the plan before more code.
## Verification (done means proven)
Carbon high verifier opens cited paths, re-runs claimed test/build commands, rejects unproven work, never edits code. Done requires acceptance tests actually run and passing (paste command + output tail), no weakened/deleted assertions, diff summary of every file changed. If a test cannot run, say so plainly; never claim a pass that did not happen.
## Boundaries
No publishing, deploying, deleting data, payments, new accounts, or messages to third parties without Yiu relaying Chan's explicit approval. No company-internal figures, organisation data, credentials, or private conversation content in code, commits, prompts, or reports. Keep changes inside brief file ownership.
## Report back to Yiu
1. What was built/changed, file by file. 2. Which model did what. 3. Test/build commands and actual results. 4. Anything unverified, blocked, or escalated, and why. 5. The single next step, if any.
