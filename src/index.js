// TriageMate: three Rovo agent actions that triage Jira issues.
//
// Patterns follow the Codegeist 2026 reference implementation (dev.to TWG
// tutorial): payload.context.accountId is the asker, payload.context.jira.issueKey
// is the issue on screen, payload.context.cloudId is the site, asUser() Jira
// REST + Teamwork Graph, every handler returns JSON + a notes array, and one
// JSON log line is written per call.
//
// All actions are GET: agents triggered by automation rules will not call
// CREATE / UPDATE / DELETE / TRIGGER actions, and these actions only read.
// Writes (labels, comments, assignment) happen in the trigger, src/autotriage.js.
import api, { route } from "@forge/api";
import { twgAll, Q, userAri, workItemAri } from "./twg.js";
import {
  extractKeywords,
  buildDedupeJql,
  scoreCandidates,
  suggestLabels,
  rankOwnerCandidates,
  draftFirstResponse,
} from "./triage.js";

const log = (event, data) => console.log(JSON.stringify({ triagemate: event, ...data }));

// Rovo puts the person chatting in payload.context.accountId.
const askerOf = (payload) => payload?.context?.accountId || null;

// Resolve the issue key: explicit input wins, then the issue open on screen.
const issueKeyOf = (payload) =>
  String(payload?.issueKey || payload?.context?.jira?.issueKey || "").trim().toUpperCase();

const OPEN_STATUSES = /^(done|closed|resolved)$/i;

// Read one issue via Jira REST as the user: proves they can see it and gives
// us its numeric id (for the Teamwork Graph ARI) plus project/components.
async function readIssue(key) {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${key}?fields=summary,description,project,components,status,assignee,reporter`);
  if (res.status === 404) return { error: `${key} does not exist or you cannot see it.` };
  if (!res.ok) return { error: `Could not read ${key} (${res.status}).` };
  const issue = await res.json();
  return {
    issue: {
      id: issue.id,
      key: issue.key,
      summary: issue.fields?.summary || "",
      description: issue.fields?.description?.content
        ? flattenDoc(issue.fields.description)
        : typeof issue.fields?.description === "string"
          ? issue.fields.description
          : "",
      projectKey: issue.fields?.project?.key || "",
      components: (issue.fields?.components || []).map((c) => c.name),
      status: issue.fields?.status?.name || "",
      assignee: issue.fields?.assignee
        ? { accountId: issue.fields.assignee.accountId, displayName: issue.fields.assignee.displayName }
        : null,
      reporter: issue.fields?.reporter
        ? { accountId: issue.fields.reporter.accountId, displayName: issue.fields.reporter.displayName }
        : null,
      self: issue.self,
    },
  };
}

// Flatten an Atlassian Document Format description into plain text.
function flattenDoc(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(flattenDoc).join(" ");
  if (node.type === "text") return node.text || "";
  return flattenDoc(node.content);
}

// JQL-search for issues similar to `issue`, scored with triage.js.
// Returns { duplicates, notes } — duplicates exclude the issue itself.
async function findSimilar(issue, notes, maxResults = 10) {
  const keywords = extractKeywords(`${issue.summary} ${issue.description}`);
  if (keywords.length === 0) {
    notes.push("no keywords could be extracted from the issue, so no similar issues were searched");
    return { duplicates: [], notes };
  }
  let jql;
  try {
    jql = buildDedupeJql(issue.projectKey, keywords);
  } catch (e) {
    notes.push(`could not build the duplicate search: ${e.message}`);
    return { duplicates: [], notes };
  }
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=${maxResults + 1}&fields=summary,description,project,components,status`);
  if (!res.ok) {
    notes.push(`similar-issue search could not be read (${res.status})`);
    return { duplicates: [], notes };
  }
  const body = await res.json();
  const candidates = (body.issues || [])
    .filter((i) => i.key !== issue.key)
    .slice(0, maxResults)
    .map((i) => ({
      key: i.key,
      summary: i.fields?.summary || "",
      description: typeof i.fields?.description === "string" ? i.fields.description : "",
      projectKey: i.fields?.project?.key || "",
      components: (i.fields?.components || []).map((c) => c.name),
      status: i.fields?.status?.name || "",
    }));
  const duplicates = scoreCandidates(issue, candidates);
  return { duplicates, notes };
}

async function teamsOf(accountId, notes) {
  const r = await twgAll("userTeams", Q.userTeams, { userId: userAri(accountId) }, "atlassianUserInTeams");
  if (!r.ok) notes.push(`teams could not be read: ${r.error}`);
  else if (!r.complete) notes.push("team list may be incomplete");
  return r.nodes.map((t) => ({ id: t.id, name: t.displayName }));
}

// Action 1: find duplicates of one issue.
export async function findDuplicates(payload) {
  const t0 = Date.now();
  const notes = [];
  const key = issueKeyOf(payload);
  if (!key) return { error: "Which issue? Give me a key such as PROJ-123." };
  const read = await readIssue(key);
  if (read.error) return { error: read.error };
  const issue = read.issue;
  const { duplicates } = await findSimilar(issue, notes);
  const labels = suggestLabels(issue);
  log("find-duplicates", { ms: Date.now() - t0, key, duplicates: duplicates.length, notes: notes.length });
  return {
    issue: { key: issue.key, summary: issue.summary, status: issue.status, labels },
    duplicates: duplicates.map((d) => ({ ...d, likelyDuplicate: d.score >= 0.6 })),
    notes,
  };
}

// Action 2: suggest who should own one issue.
export async function suggestOwner(payload) {
  const t0 = Date.now();
  const notes = [];
  const key = issueKeyOf(payload);
  if (!key) return { error: "Which issue? Give me a key such as PROJ-123." };
  const read = await readIssue(key);
  if (read.error) return { error: read.error };
  const issue = read.issue;

  const { duplicates } = await findSimilar(issue, notes);
  const similarKeys = duplicates.filter((d) => d.score >= 0.3).map((d) => d.key);

  // Owner signals: who was assigned to / commented on similar issues.
  // Jira REST history is the source here (TWG assigned-work queries are
  // per-person, and we need the people behind a set of issues).
  const signals = new Map();
  const addSignal = (accountId, displayName, field) => {
    if (!accountId) return;
    const row = signals.get(accountId) || {
      accountId,
      displayName: displayName || accountId,
      similarAssigned: 0,
      similarCommented: 0,
      openWorkload: 0,
      teamMatch: false,
    };
    row[field] += 1;
    signals.set(accountId, row);
  };

  for (const similarKey of similarKeys.slice(0, 5)) {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${similarKey}?fields=assignee,comment`);
    if (!res.ok) {
      notes.push(`could not read similar issue ${similarKey} (${res.status})`);
      continue;
    }
    const similar = await res.json();
    const assignee = similar.fields?.assignee;
    addSignal(assignee?.accountId, assignee?.displayName, "similarAssigned");
    for (const comment of similar.fields?.comment?.comments || []) {
      addSignal(comment.author?.accountId, comment.author?.displayName, "similarCommented");
    }
  }

  // Enrich each candidate via Teamwork Graph: their teams + open assigned
  // count. Capped at 8 candidates, 1 page each, to stay inside the ~20s
  // Rovo action timeout.
  const askerTeams = askerOf(payload) ? await teamsOf(askerOf(payload), notes) : [];
  const askerTeamIds = new Set(askerTeams.map((t) => t.id));
  const candidates = [...signals.values()].slice(0, 8);
  for (const candidate of candidates) {
    const [teams, assigned] = await Promise.all([
      teamsOf(candidate.accountId, notes),
      twgAll("assignedWork", Q.assignedWork, { userId: userAri(candidate.accountId) }, "atlassianUserAssignedJiraWorkItems", 1),
    ]);
    if (teams.some((t) => askerTeamIds.has(t.id))) candidate.teamMatch = true;
    if (!assigned.ok) notes.push(`assigned work could not be read for ${candidate.displayName}: ${assigned.error}`);
    else candidate.openWorkload = assigned.nodes.filter((n) => n.status?.name && !OPEN_STATUSES.test(n.status.name)).length;
  }

  const ranked = rankOwnerCandidates(candidates);
  const draft = draftFirstResponse(issue, { duplicates, owner: ranked[0], labels: suggestLabels(issue) });
  log("suggest-owner", { ms: Date.now() - t0, key, candidates: ranked.length, notes: notes.length });
  return {
    issue: { key: issue.key, summary: issue.summary, status: issue.status },
    candidates: ranked,
    draftFirstResponse: draft,
    notes,
  };
}

// Action 3: context on one issue — assignee, reporter, recent commenters, goals.
export async function issueContext(payload) {
  const t0 = Date.now();
  const notes = [];
  const key = issueKeyOf(payload);
  if (!key) return { error: "Which issue? Give me a key such as PROJ-123." };
  const read = await readIssue(key);
  if (read.error) return { error: read.error };
  const issue = read.issue;

  const cloudId = payload?.context?.cloudId;
  if (!cloudId) {
    notes.push("no site id was available, so Teamwork Graph context could not be read");
    log("issue-context", { ms: Date.now() - t0, key, notes: notes.length });
    return {
      issue: { key: issue.key, summary: issue.summary, status: issue.status, assignee: issue.assignee?.displayName || null, reporter: issue.reporter?.displayName || null },
      commenters: [],
      goals: [],
      notes,
    };
  }
  const ari = workItemAri(cloudId, issue.id);
  const [comments, goals] = await Promise.all([
    twgAll("workItemComments", Q.workItemComments, { id: ari, since: "P90D" }, "jiraWorkItemComments"),
    twgAll("workItemGoals", Q.workItemGoals, { id: ari }, "jiraWorkItemGoals"),
  ]);
  if (!comments.ok) notes.push(`comments could not be read: ${comments.error}`);
  if (!goals.ok) notes.push(`goals could not be read: ${goals.error}`);

  // Count comments per author.
  const byAuthor = new Map();
  for (const c of comments.nodes) {
    const name = c.author?.name || "unknown";
    const row = byAuthor.get(name) || { name, comments: 0, lastAt: null };
    row.comments += 1;
    if (!row.lastAt || c.createdAt > row.lastAt) row.lastAt = c.createdAt;
    byAuthor.set(name, row);
  }
  const commenters = [...byAuthor.values()].sort((a, b) => b.comments - a.comments);

  log("issue-context", { ms: Date.now() - t0, key, commenters: commenters.length, goals: goals.nodes.length, notes: notes.length });
  return {
    issue: {
      key: issue.key,
      summary: issue.summary,
      status: issue.status,
      assignee: issue.assignee?.displayName || null,
      reporter: issue.reporter?.displayName || null,
    },
    commenters,
    goals: goals.nodes.map((g) => ({ name: g.name, url: g.url })),
    notes,
  };
}
