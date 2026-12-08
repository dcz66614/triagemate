# TriageMate

A Forge app for Codegeist 2026 — a Rovo agent that triages Jira issues: it finds
duplicates, suggests labels, suggests the right owner from Teamwork Graph
context, and drafts a first response.

- **Event:** Codegeist 2026 — https://codegeist2026.devpost.com/
- **Deadline:** 22 Dec 2026, 20:00 London
- **Category:** Apps for Software Teams
- **Bonus targets:** Best Agents (rovo:agent) + Best Teamwork Graph integration

## How the pieces fit

| File | What it does |
| --- | --- |
| `manifest.yml` | One `rovo:agent` (triage-mate), three GET actions, a `trigger` on issue creation, a `jira:issuePanel`, and 9 scopes. |
| `prompts/prompt.md` | The Rovo agent prompt: which action answers which question, and the "say incomplete, never invent" rules. |
| `src/twg.js` | Teamwork Graph client: curated GraphQL queries, operation names shaped `triagemate_<operation>`, 25 rows/page, retries with backoff, `requestTeamworkGraph` on `asUser()` only. Never throws — returns `{ ok, data, error, ms }`. |
| `src/triage.js` | Pure triage logic (zero `@forge/api` imports): keyword extraction, dedupe JQL, duplicate scoring, label rules, owner ranking, first-response draft. Fully unit-tested. |
| `src/index.js` | The three GET action handlers: `findDuplicates`, `suggestOwner`, `issueContext`. Each returns JSON + a `notes` array and logs one JSON line per call. |
| `src/autotriage.js` | Trigger handler: on issue creation, runs dedupe + labels + owner suggestion + draft comment (Jira REST writes). |
| `src/panel.js` | Issue panel: shows triage status/suggestions with a re-run button. |
| `tests/triage.test.js` | `node:test` tests for `src/triage.js`. |

Key design decisions (from the reference implementation pattern):

- **All agent actions are GET.** Agents triggered by automation rules will not
  call CREATE/UPDATE/DELETE/TRIGGER actions, and these actions only read.
  Writes happen in the trigger (`src/autotriage.js`).
- **Teamwork Graph is read as the user** (`api.asUser()`), so results are
  permission-filtered to what the asker can already see. The trigger has no
  user, so it uses Jira REST history for owner signals instead.
- **An empty result is not proof of nothing.** Every handler carries a `notes`
  array; if a source could not be read, the agent says that part may be
  incomplete instead of saying there is nothing.
- **No Forge LLM calls.** Triage is deterministic logic + the Rovo agent prompt.

## Run the tests

```bash
npm test
```

## Deploy (Sam — needs your Atlassian account)

No accounts were created by agents. The Atlassian Cloud developer site /
Forge access signup is a Sam-only step — do it yourself, agents cannot do it
for you. (Devpost registration for Codegeist under account dcz66614 is handled
separately by the main agent, not part of this app's deploy steps.)

From the app directory:

```bash
forge login
forge register          # fills app.id in manifest.yml
forge deploy -e development
forge install --site <your-site> --product jira
forge tunnel            # for local development
```

Requirements: a Jira Cloud site on a Standard, Premium or Enterprise plan
(Rovo is paid-only; a trial includes it) and organization admin rights to
approve the Teamwork Graph scopes. For the judges' install link, deploy with
`forge deploy -e production` and share via the developer console
(Distribution → Sharing, Jira as the install target).

## What is verified (Dec 2026)

- **Live on a real Jira site** (triagemate-dev.atlassian.net, project KAN):
  the create-issue trigger auto-adds labels, posts a first-response comment,
  links duplicates, and suggests an owner. The app's own account is excluded
  from owner candidates.
- **`forge lint` clean, tests 16/16** (`npm test`).
- **Issue panel is a known open problem**: it renders only a skeleton and
  the frontend never invokes the resolver (zero calls in Forge logs). Under
  investigation — see BUILD_LOG.md.
- Privacy policy: [PRIVACY.md](PRIVACY.md). Terms: [TERMS.md](TERMS.md).
