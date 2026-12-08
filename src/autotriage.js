// Auto-triage trigger for TriageMate (Codegeist 2026).
//
// Runs on `avi:jira:created:issue`. Everything here runs as the app
// (api.asApp()), so it can write to Jira without a user in context.
// The trigger must NOT use the Teamwork Graph API: TWG requestTeamworkGraph
// exists on api.asUser() only, and a trigger has no user. Owner signals
// therefore come from Jira REST history (similar issues' assignees and
// recent commenters + open workload). The Rovo agent actions in
// src/index.js use TWG for the same question when a user IS present.
//
// Every step is failure-tolerant: a failed step logs and is skipped, and
// autoTriage never throws. A half-triaged issue is better than a crashed
// trigger (Forge retries failed triggers, which would double-post comments).
//
// Pure triage logic lives in ./triage.js (no @forge/api imports); this file
// owns all Forge/Jira I/O. The panel (src/panel.js) reuses runTriageForIssue
// through its `rerunTriage` resolver instead of duplicating these steps.

import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import {
  extractKeywords,
  buildDedupeJql,
  scoreCandidates,
  suggestLabels,
  rankOwnerCandidates,
  draftFirstResponse,
  isAppAccount,
  DUPLICATE_LINK_THRESHOLD,
  ASSIGN_THRESHOLD,
} from './triage.js';

// Thresholds live in ./triage.js (pure module) so the browser bundle can
// use them without importing this file; re-exported here for importers
// that already take them from this module.
export { DUPLICATE_LINK_THRESHOLD, ASSIGN_THRESHOLD } from './triage.js';
const MAX_DEDUPE_RESULTS = 10;
const MAX_OWNER_SIGNALS = 5; // similar issues consulted for owner signals
const MAX_COMMENTS_PER_ISSUE = 5;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

// Jira Cloud stores descriptions as Atlassian Document Format (ADF).
// Walk the doc and pull out plain text for keyword extraction/scoring.
export function adfToText(adf) {
  if (!adf) return '';
  if (typeof adf === 'string') return adf;
  if (Array.isArray(adf.content)) {
    return adf.content.map(adfToText).join('\n');
  }
  if (adf.type === 'text') return adf.text || '';
  if (Array.isArray(adf.marks)) return '';
  return '';
}

// Strip the markdown draftFirstResponse() returns down to plain text, so the
// ADF comment body we POST contains no markdown artefacts.
export function toPlainText(markdown) {
  return String(markdown || '')
    .replace(/^#{1,6}\s+/gm, '') // headings -> plain lines
    .replace(/\*\*([^*]+)\*\*/g, '$1') // **bold** -> bold
    .replace(/\*([^*]+)\*/g, '$1') // *italic* -> italic
    .replace(/`([^`]+)`/g, '$1') // `code` -> code
    .replace(/^\s*[-*]\s+/gm, '- ') // bullets normalised
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // [text](url) -> text
    .trim();
}

// Minimal fetch wrapper: returns { ok, status, data } and never throws on
// HTTP errors; only network-level failures throw, and callers catch those.
// `path` is a route object built at the call site with the `route` tag
// (route`/rest/api/3/issue/${issueKey}?...`). Two wrong ways, both proven
// by live Forge logs: route`${path}` treats the whole path as ONE
// interpolated segment and dies with "Disallowing path manipulation
// attempt" (KAN-4, 21:26 UTC 2026-12-07); a plain string dies with "You
// must create your route using the 'route' export" (KAN-5, 21:43 UTC).
// The tag must receive the path as the template, with only the dynamic
// values (issue keys, numbers) interpolated.
async function jiraRequest(method, path, body) {
  const res = await api
    .asApp()
    .requestJira(path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { ok: res.ok, status: res.status, data };
}

// ---------------------------------------------------------------------------
// Pure summary builder — shared by the trigger and the issue panel, so the
// comment posted on the issue and the panel show the same triage result.
// ---------------------------------------------------------------------------
export function buildTriageSummary(issue, duplicates, labels, owner) {
  const topDuplicate =
    Array.isArray(duplicates) && duplicates.length > 0 ? duplicates[0] : null;
  return {
    issueKey: issue?.key || '',
    summary: issue?.summary || '',
    status: issue?.status || '',
    triagedAt: new Date().toISOString(),
    duplicates: (duplicates || []).map((d) => ({
      key: d.key,
      summary: d.summary,
      status: d.status,
      score: d.score,
      reasons: d.reasons || [],
    })),
    labels: [...(labels || [])],
    owner: owner
      ? {
          accountId: owner.accountId,
          displayName: owner.displayName,
          score: owner.score,
          reasons: owner.reasons || [],
        }
      : null,
    // Derived flags the panel renders directly.
    topDuplicateScore: topDuplicate ? topDuplicate.score : 0,
    linkedDuplicateKey:
      topDuplicate && topDuplicate.score >= DUPLICATE_LINK_THRESHOLD
        ? topDuplicate.key
        : null,
    assignedOwner: owner && owner.score >= ASSIGN_THRESHOLD ? owner : null,
    draftPosted: false,
    linked: false,
  };
}

// ---------------------------------------------------------------------------
// Core triage pipeline for one issue key. Used by the trigger (autoTriage)
// and by the panel's `rerunTriage` resolver. Returns the stored record.
// ---------------------------------------------------------------------------
export async function runTriageForIssue(issueKey) {
  const startedAt = new Date().toISOString();
  let issue = { key: issueKey };
  let duplicates = [];
  let labels = [];
  let owner = null;
  let draftPosted = false;
  let linked = false;
  let draftText = '';

  // (2) Read the issue.
  try {
    const res = await jiraRequest(
      'GET',
      route`/rest/api/3/issue/${issueKey}?fields=summary,description,project,components,issuetype,labels,assignee,status,reporter`,
    );
    if (!res.ok) {
      console.log(
        JSON.stringify({
          triage: 'read-issue-failed',
          issueKey,
          status: res.status,
        }),
      );
      return null;
    }
    const f = res.data?.fields || {};
    issue = {
      key: res.data?.key || issueKey,
      summary: f.summary || '',
      // Description is ADF in Jira Cloud; keep the raw doc and a text form.
      description: adfToText(f.description),
      descriptionAdf: f.description || null,
      projectKey: f.project?.key || '',
      project: f.project || null,
      components: (f.components || []).map((c) => c.name),
      issueType: f.issuetype?.name || '',
      labels: [...(f.labels || [])],
      assignee: f.assignee
        ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName }
        : null,
      status: f.status?.name || '',
      reporter: f.reporter
        ? { accountId: f.reporter.accountId, displayName: f.reporter.displayName }
        : null,
    };
  } catch (error) {
    console.log(
      JSON.stringify({ triage: 'read-issue-error', issueKey, error: String(error) }),
    );
    return null;
  }

  // (3) Dedupe: build JQL from keywords, search, score, exclude self.
  // NOTE: POST /rest/api/3/search is gone (410 Gone) on this Cloud site —
  // the JQL search endpoint is POST /rest/api/3/search/jql (same body
  // shape; the response has `issues` but no `total`). src/index.js
  // already used the new endpoint; this file was still on the old one,
  // which is why KAN-6 triaged with zero duplicates on 2026-12-07.
  try {
    const keywords = extractKeywords(`${issue.summary} ${issue.description}`);
    const jql = buildDedupeJql(issue.projectKey, keywords);
    const res = await jiraRequest('POST', route`/rest/api/3/search/jql`, {
      jql,
      maxResults: MAX_DEDUPE_RESULTS,
      fields: ['summary', 'status', 'assignee', 'components'],
    });
    if (res.ok && Array.isArray(res.data?.issues)) {
      const candidates = res.data.issues
        .filter((c) => c.key !== issue.key)
        .map((c) => ({
          key: c.key,
          summary: c.fields?.summary || '',
          description: '',
          status: c.fields?.status?.name || '',
          projectKey: issue.projectKey,
          components: (c.fields?.components || []).map((x) => x.name),
        }));
      duplicates = scoreCandidates(issue, candidates);
    } else {
      console.log(
        JSON.stringify({
          triage: 'dedupe-search-failed',
          issueKey,
          status: res.status,
        }),
      );
    }
  } catch (error) {
    console.log(
      JSON.stringify({ triage: 'dedupe-error', issueKey, error: String(error) }),
    );
  }

  // (4) Labels.
  try {
    labels = suggestLabels(issue);
  } catch (error) {
    console.log(
      JSON.stringify({ triage: 'labels-error', issueKey, error: String(error) }),
    );
    labels = ['triage-reviewed'];
  }

  // (5) Owner signals from Jira REST history (NOT Teamwork Graph — see
  // file header: TWG is asUser-only and a trigger has no user).
  // teamMatch is always false here; the Rovo agent (src/index.js) is the
  // place that can resolve real team membership via TWG as the user.
  //
  // The app's own account must never be a candidate: the trigger runs as
  // the app, so its comments are signals pointing back at itself (KAN-7
  // was auto-assigned to TriageMate on 2026-12-07 for exactly this reason).
  // Resolve the app's accountId once via /rest/api/3/myself as the app;
  // accountType "app" on the user objects is the primary filter and the
  // accountId match is the backstop. Either lookup failing is tolerated —
  // the accountType filter alone covers the normal case.
  let appAccountId = null;
  try {
    const self = await jiraRequest('GET', route`/rest/api/3/myself`);
    if (self.ok && self.data?.accountId) appAccountId = self.data.accountId;
  } catch {
    // Continue with accountType filtering only.
  }
  try {
    const signalsByAccount = new Map();
    const topSimilar = duplicates.slice(0, MAX_OWNER_SIGNALS);
    for (const dup of topSimilar) {
      let similarIssue = null;
      try {
        const res = await jiraRequest(
          'GET',
          route`/rest/api/3/issue/${dup.key}?fields=assignee`,
        );
        if (res.ok) similarIssue = res.data;
      } catch {
        // One unreadable similar issue must not block the rest.
      }
      const assignee = similarIssue?.fields?.assignee;
      if (assignee?.accountId && !isAppAccount(assignee, appAccountId)) {
        const entry = signalsByAccount.get(assignee.accountId) || {
          accountId: assignee.accountId,
          displayName: assignee.displayName || assignee.accountId,
          similarAssigned: 0,
          similarCommented: 0,
          openWorkload: 0,
          teamMatch: false,
        };
        entry.similarAssigned += 1;
        signalsByAccount.set(assignee.accountId, entry);
      }

      try {
        const res = await jiraRequest(
          'GET',
          route`/rest/api/3/issue/${dup.key}/comment?maxResults=${MAX_COMMENTS_PER_ISSUE}`,
        );
        if (res.ok && Array.isArray(res.data?.comments)) {
          for (const comment of res.data.comments) {
            const author = comment?.author;
            if (!author?.accountId || isAppAccount(author, appAccountId)) continue;
            const entry = signalsByAccount.get(author.accountId) || {
              accountId: author.accountId,
              displayName: author.displayName || author.accountId,
              similarAssigned: 0,
              similarCommented: 0,
              openWorkload: 0,
              teamMatch: false,
            };
            entry.similarCommented += 1;
            signalsByAccount.set(author.accountId, entry);
          }
        }
      } catch {
        // Comment history is a nice-to-have; skip it on failure.
      }
    }

    // Open workload per candidate (cap: one small count query each, and
    // tolerate failure as "workload unknown" rather than blocking triage).
    for (const signal of signalsByAccount.values()) {
      try {
        const workloadJql =
          `assignee = "${String(signal.accountId).replace(/["\\]/g, '\\$&')}" ` +
          `AND status NOT IN (Done, Closed, Resolved)`;
        const res = await jiraRequest('POST', route`/rest/api/3/search/jql`, {
          jql: workloadJql,
          maxResults: 50,
          fields: ['summary'],
        });
        // The /search/jql endpoint returns no `total`; the count is the
        // number of issues returned, capped at 50 — enough for a relative
        // workload ranking signal, exact counts are not needed.
        signal.openWorkload =
          res.ok && Array.isArray(res.data?.issues) ? res.data.issues.length : 0;
      } catch {
        signal.openWorkload = 0;
      }
    }

    const ranked = rankOwnerCandidates([...signalsByAccount.values()]);
    owner = ranked.length > 0 ? ranked[0] : null;
  } catch (error) {
    console.log(
      JSON.stringify({ triage: 'owner-error', issueKey, error: String(error) }),
    );
    owner = null;
  }

  // Shared summary (panel and comment agree) + draft first response.
  const summary = buildTriageSummary(issue, duplicates, labels, owner);
  try {
    draftText = draftFirstResponse(issue, {
      duplicates,
      labels,
      owner: summary.assignedOwner || owner,
    });
  } catch (error) {
    console.log(
      JSON.stringify({ triage: 'draft-error', issueKey, error: String(error) }),
    );
    draftText = '';
  }
  summary.draft = draftText;

  // (6) Write back. Each write is independent and failure-tolerant.
  // Labels + assignee (assignee only when confident and none set yet).
  try {
    const fields = {};
    const mergedLabels = [...new Set([...(issue.labels || []), ...labels])];
    if (mergedLabels.length > 0) fields.labels = mergedLabels;
    if (summary.assignedOwner && !issue.assignee) {
      fields.assignee = { accountId: summary.assignedOwner.accountId };
    }
    if (Object.keys(fields).length > 0) {
      const res = await jiraRequest('PUT', route`/rest/api/3/issue/${issue.key}`, {
        fields,
      });
      if (!res.ok) {
        console.log(
          JSON.stringify({
            triage: 'update-issue-failed',
            issueKey,
            status: res.status,
          }),
        );
      }
    }
  } catch (error) {
    console.log(
      JSON.stringify({ triage: 'update-issue-error', issueKey, error: String(error) }),
    );
  }

  // Draft first response as a comment (ADF doc, plain text only).
  if (draftText) {
    try {
      const res = await jiraRequest('POST', route`/rest/api/3/issue/${issue.key}/comment`, {
        body: {
          type: 'doc',
          version: 1,
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: toPlainText(draftText) }],
            },
          ],
        },
      });
      draftPosted = res.ok;
      if (!res.ok) {
        console.log(
          JSON.stringify({
            triage: 'comment-failed',
            issueKey,
            status: res.status,
          }),
        );
      }
    } catch (error) {
      console.log(
        JSON.stringify({ triage: 'comment-error', issueKey, error: String(error) }),
      );
    }
  }

  // Duplicate link (only for a confident match). If the "Duplicate" link
  // type does not exist on the site, Jira returns 400/404 — log and
  // continue; never fail the whole triage over it.
  if (summary.linkedDuplicateKey) {
    try {
      const res = await jiraRequest('POST', route`/rest/api/3/issueLink`, {
        type: { name: 'Duplicate' },
        inwardIssue: { key: issue.key },
        outwardIssue: { key: summary.linkedDuplicateKey },
      });
      linked = res.ok;
      if (!res.ok) {
        console.log(
          JSON.stringify({
            triage: 'issue-link-failed',
            issueKey,
            duplicateKey: summary.linkedDuplicateKey,
            status: res.status,
            note: 'Link type "Duplicate" may not exist on this site; continuing.',
          }),
        );
      }
    } catch (error) {
      console.log(
        JSON.stringify({
          triage: 'issue-link-error',
          issueKey,
          duplicateKey: summary.linkedDuplicateKey,
          error: String(error),
        }),
      );
    }
  }

  // (7) Store the record and log one JSON summary line.
  summary.draftPosted = draftPosted;
  summary.linked = linked;
  summary.startedAt = startedAt;
  try {
    await kvs.set(`triage:${issue.key}`, summary);
  } catch (error) {
    console.log(
      JSON.stringify({ triage: 'storage-error', issueKey, error: String(error) }),
    );
  }
  console.log(
    JSON.stringify({
      triage: 'complete',
      issueKey: issue.key,
      duplicates: duplicates.map((d) => ({ key: d.key, score: d.score })),
      labels,
      owner: owner
        ? { accountId: owner.accountId, displayName: owner.displayName, score: owner.score }
        : null,
      draftPosted,
      linked,
    }),
  );
  return summary;
}

// ---------------------------------------------------------------------------
// Trigger handler: avi:jira:created:issue (manifest function key autoTriage).
// ---------------------------------------------------------------------------
export async function autoTriage(event) {
  const issueKey = event?.issue?.key || event?.issueKey || null;
  if (!issueKey) {
    console.log(
      JSON.stringify({ triage: 'no-issue-key', event: event ? Object.keys(event) : [] }),
    );
    return;
  }
  try {
    await runTriageForIssue(issueKey);
  } catch (error) {
    // Never throw from a trigger: a throw retries the trigger and would
    // double-post the draft comment. Everything is already logged above.
    console.log(
      JSON.stringify({ triage: 'fatal', issueKey, error: String(error) }),
    );
  }
}
