# Privacy Policy — TriageMate

**Developer:** Chengze Du (individual developer), contact: jalenbrunson6666@gmail.com
**Effective date:** 8 December 2026

TriageMate is a Forge app for Jira, built for Codegeist 2026. It triages Jira
issues: it finds duplicates, suggests labels, suggests an owner, and drafts a
first response. This policy explains what it accesses and stores.

## What the app accesses

- **Jira issue data** — issue summaries, descriptions, comments, labels,
  assignees and issue links — read through Atlassian's Forge APIs, only when
  triaging a newly created issue, when you ask the Rovo agent, or when you
  open the TriageMate issue panel.
- **Teamwork Graph context** — read as the requesting user, so results are
  limited to what that user can already see in Jira.
- **Your Atlassian account ID and display name** — used only to rank owner
  suggestions from similar issues and their comment authors.

## What the app stores

Triage results are stored in Atlassian Forge app storage, keyed by issue key.
Each stored record contains the issue's labels, duplicate matches, the
suggested owner's Atlassian account ID and display name, the drafted first
response, and status flags (comment posted, duplicate linked). Records have
no expiry and are kept until the app is uninstalled or the data is removed.
To request deletion of stored triage data, contact jalenbrunson6666@gmail.com.

## What the app does not do

- **No data leaves Atlassian's Forge platform.** Triage is deterministic
  logic running inside Forge; the app makes no calls to external services,
  no external AI models, and no analytics providers.
- **No data is sold, shared, or used for advertising.**
- **No data is collected from people who do not use the app.** Owner
  suggestions are derived from Jira activity that is already visible to the
  user asking.

## Changes

If this policy changes, the updated version will be posted here with a new
effective date.
