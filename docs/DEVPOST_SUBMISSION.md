# TriageMate — Devpost submission text (Codegeist 2026)

Copy each section into the matching Devpost form field. Do NOT submit
anything from here — Sam (or the main agent, for the Devpost account step)
submits via the form. Video URL and installation link are filled in once
they exist; the placeholders below must be replaced before submitting.

## Title
TriageMate

## Tagline
Jira triage that runs itself: duplicates found, labels applied, the right owner picked, first reply drafted — the second an issue is created.

## Description

### Problem
Every new Jira issue lands in the same queue, and triage is manual,
repetitive, and slow. Someone has to read the issue, check whether it was
already reported, guess the right labels, work out who should own it, and
write a first reply. On a busy team that is hours a week of skilled
people doing pattern-matching — and while an issue sits untriaged, the
reporter hears nothing.

### Solution
TriageMate is a Forge app that triages Jira issues automatically. The
moment an issue is created, a trigger runs four steps: it searches the
project for similar open issues and links likely duplicates; it applies
labels from the issue text; it suggests (and, when confident, assigns) the
best owner based on who worked on similar issues and how busy they are;
and it posts a drafted first response as a comment. The same triage brain
is also a Rovo agent you can chat with ("who should own this issue?",
"find duplicates of this issue"), and an issue panel shows every triage
result with scores and reasons — plus a Re-run triage button when the
issue changes.

### How it works
- **Trigger (`avi:jira:created:issue`)** — `src/autotriage.js` runs as the
  app via `api.asApp().requestJira()`: it reads the new issue, builds a
  JQL text search from extracted keywords, scores candidates by token
  overlap, project, component and open status, suggests labels from
  keyword rules, and ranks owners from similar issues' assignees, recent
  commenters and open workload. Every step is failure-tolerant and logged;
  the trigger never throws, so it can never double-post.
- **Duplicate linking** — a top match scoring 0.6 or above is linked with
  the `Duplicate` issue link type (if a site has no such link type, it logs
  and continues instead of failing triage). Owner assignment needs a score
  of 0.7 or above and only fires when no assignee is set yet.
- **Rovo agent (`rovo:agent`)** — three GET-only actions (`find-duplicates`,
  `suggest-owner`, `issue-context`) answer triage questions in Rovo chat.
  Agent actions are GET-only by design: agents triggered by automation
  rules do not call write actions.
- **Teamwork Graph** — the agent actions consume the Teamwork Graph API
  (`src/twg.js`: curated GraphQL queries, operation names, 25-row paging,
  retries with backoff) to answer who worked on what, who is involved in
  an issue, and team workload. The trigger deliberately does NOT use
  Teamwork Graph: `requestTeamworkGraph` exists on `api.asUser()` only and
  a trigger has no user, so the trigger uses Jira REST history for the same
  owner signals instead.
- **Issue panel (`jira:issuePanel`, UI Kit 2)** — `src/panel.js` shows the
  stored triage record (Forge storage, `triage:<issueKey>`): triage time,
  duplicate candidates with scores, suggested labels, suggested owner with
  reasons, and the draft first response. Re-run triage invokes a resolver
  that runs the exact same pipeline as the trigger, so panel and trigger
  can never disagree.
- **No Forge LLM calls** — all triage logic is deterministic (keyword
  extraction, Jaccard scoring, rule-based labels, signal-ranked owners),
  so results are explainable and reproducible.

### Teamwork Graph + Rovo usage (bonus prizes)
- **Best Agents:** the `rovo:agent` module (TriageMate) with three reusable
  GET actions other agents can call.
- **Best apps with Teamwork Graph integration:** the agent consumes the
  Teamwork Graph API (curated queries for assigned work, issue people and
  team workload) to ground owner suggestions in real work history.

## Category
Apps for Software Teams

## Bonus prizes entered
- Best Agents (Rovo / assignable agents)
- Best apps with Teamwork Graph integration

NOT entered: Best Marketplace published app — a Marketplace listing
conflicts with the public installation link judges need (an app submitted
for Marketplace listing cannot be shared via installation link), so this
entry is distributed by installation link only.

## Built with
- Atlassian Forge (Node.js 22 runtime, `@forge/api` 8.4.0, UI Kit 2 `@forge/react`)
- Jira Cloud REST API v3 (issue search, comments, issue links, labels, assignee)
- Teamwork Graph API (curated GraphQL queries)
- Rovo agent (`rovo:agent`, three GET actions)
- JavaScript, no build step beyond `forge deploy`

## Setup instructions for judges
1. Open the installation link: **https://developer.atlassian.com/console/install/bbbe8da2-4102-43eb-8519-0f29b5c0f1c4?signature=AYABeJcLWoRHxjs0EAFtuMUb8fkAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBpa%2FHl59Trdr7YCc6QSndawAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDCTmwZHOXPK8WjYWKAIBEIA7nwiSklrPJJhGsJdVYpYa3ocHfI%2BkhJF3Pw%2FiHXvkHCRYE8HB409qFhVodFC49FjXHHszt3zojV6IdmMAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHxP%2FD4MkzKGI%2FlmvXgHHkmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM3tKsRISjWmfR4q%2BbAgEQgDtHHkEm3x1YS06IBFVa5fPuxM4S9YA0123nA64J3cEMHaB37FYTd%2BJv6b4rq01TsfoLlcY7V7my8lF%2FOwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARBT3vqtzftUt%2B4AfPWDWiIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxSAHTenqUkRXuUVtUCARCAO2OuhXmAt%2FBv93nw%2FUh29XzabP3YHKyNI4BEfS%2BayHNxMiQsB6n7YjyIhZra9iE8%2FvT6NlKyYyXh%2BvZqAgAAAAAMAAAQAAAAAAAAAAAAAAAAAG6zbK1HKrD2R%2F9p%2FpLRqOX%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJFkBsRUO8e1fxTzl8uM4dd9Q1kUiDacQQNUMSarSmyf0fJkJ1ckLx48n0dvi8fEW8ANxedPLZzISHN25h%2Ff0I0gu0%3D&product=jira**
   (public sharing link from the developer console, Distribution → Sharing).
2. Install TriageMate on your Jira Cloud site and approve the requested
   scopes (Jira read/write, Jira user read, Teamwork Graph read scopes,
   Forge storage). A Standard or Premium trial site includes Rovo; a free
   site can install the app but Rovo chat needs a paid plan or trial.
3. Create a Jira issue in any project (leave assignee and labels empty).
   Within seconds TriageMate labels it, links any likely duplicate, assigns
   a confident owner, and posts a drafted first response as a comment.
4. Open the TriageMate panel on the issue to see duplicates with scores,
   labels, owner with reasons, and the draft — and Re-run triage.
5. In Rovo chat, ask TriageMate "Who should own this issue?" or
   "Find duplicates of this issue".
6. Demo video (under 5 minutes, public on YouTube):
   **<PASTE YOUTUBE URL HERE>**
7. Source code: **https://github.com/dcz66614/triagemate**

## Submission checklist (for Sam — see docs/SAM_CHECKLIST.md)
- [ ] Devpost registration (in progress by main agent, account dcz66614)
- [ ] Installation link copied from the developer console (public Sharing)
- [ ] Demo video recorded (< 5 min) and public on YouTube
- [ ] Video URL + installation link pasted into this text
- [ ] Category: Apps for Software Teams; bonuses: Best Agents, Best Teamwork Graph
- [ ] Submitted before Tue 22 Dec 2026, 20:00 London (12:00 PT)
