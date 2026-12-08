// Pure triage logic — zero @forge/api imports, fully unit-testable with node:test.
// Everything here is deterministic string/number work; all Forge API calls live
// in src/index.js (agent actions) and src/autotriage.js (trigger).

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "else", "when", "while",
  "of", "to", "in", "on", "at", "by", "for", "with", "from", "as", "is", "are",
  "was", "were", "be", "been", "being", "it", "its", "this", "that", "these",
  "those", "i", "we", "you", "he", "she", "they", "my", "our", "your", "his",
  "her", "their", "not", "no", "yes", "do", "does", "did", "can", "could",
  "will", "would", "should", "please", "just", "very", "after", "before",
  "when", "where", "which", "who", "whom", "what", "how", "why", "all", "any",
  "some", "more", "most", "other", "into", "over", "under", "again", "once",
  "here", "there", "also", "than", "too", "so", "such", "up", "down", "out",
  "about", "between", "through", "during", "each", "few", "have", "has", "had",
  "am", "an", "get", "got", "make", "made", "see", "seem", "seems", "us", "me",
  "him", "them", "then", "now", "only", "own", "same", "don", "doesn", "didn",
  "isn", "aren", "wasn", "weren", "won", "wouldn", "couldn", "shouldn", "can",
]);

// Lowercase, stopword-filtered, deduped keywords, in first-seen order.
export function extractKeywords(text, max = 10) {
  if (!text) return [];
  const seen = new Set();
  const out = [];
  for (const raw of String(text).toLowerCase().split(/[^a-z0-9]+/)) {
    const word = raw.trim();
    if (word.length < 3 || STOPWORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= max) break;
  }
  return out;
}

// Escape a keyword for use inside a JQL text search term.
function escapeJqlTerm(term) {
  return term.replace(/["\\]/g, (c) => `\\${c}`);
}

// JQL text search over summary + description, restricted to the project.
// JQL `text ~ "term"` searches summary, description, comments and more;
// combining terms with OR keeps it broad, the scorer below does the ranking.
export function buildDedupeJql(projectKey, keywords) {
  const terms = (keywords || []).filter(Boolean).slice(0, 10);
  const project = String(projectKey || "").trim().toUpperCase();
  if (!project) throw new Error("buildDedupeJql: projectKey is required");
  if (terms.length === 0) return `project = ${project} ORDER BY updated DESC`;
  const clauses = terms.map((t) => `text ~ "${escapeJqlTerm(t)}"`).join(" OR ");
  return `project = ${project} AND (${clauses}) ORDER BY updated DESC`;
}

const OPEN_STATUSES = new Set([
  "open", "to do", "todo", "in progress", "in review", "review", "reopened",
  "backlog", "selected for development", "new", "triaging", "waiting",
]);

function tokenize(text) {
  return new Set(
    String(text || "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !STOPWORDS.has(w)),
  );
}

function isOpen(status) {
  return OPEN_STATUSES.has(String(status || "").trim().toLowerCase());
}

// Score candidate issues against the issue being triaged.
// Returns [{ key, summary, status, score 0..1, reasons[] }] sorted by score desc.
export function scoreCandidates(issue, candidates) {
  const issueTokens = tokenize(`${issue?.summary || ""} ${issue?.description || ""}`);
  const issueProject = String(issue?.projectKey || issue?.project?.key || "").toUpperCase();
  const issueComponents = new Set(
    (issue?.components || []).map((c) => String(typeof c === "string" ? c : c?.name || "").toLowerCase()).filter(Boolean),
  );

  const scored = (candidates || []).map((c) => {
    const candTokens = tokenize(`${c?.summary || ""} ${c?.description || ""}`);
    const reasons = [];
    let score = 0;

    // Token overlap (Jaccard) on summary + description — the main signal.
    let overlap = 0;
    for (const t of issueTokens) if (candTokens.has(t)) overlap++;
    const union = new Set([...issueTokens, ...candTokens]).size;
    const jaccard = union === 0 ? 0 : overlap / union;
    score += jaccard * 0.7;
    if (overlap > 0) reasons.push(`${overlap} shared keyword${overlap === 1 ? "" : "s"}`);

    // Same project / shared component bonus.
    const candProject = String(c?.projectKey || c?.project?.key || "").toUpperCase();
    if (issueProject && candProject && issueProject === candProject) {
      score += 0.1;
      reasons.push("same project");
    }
    const candComponents = (c?.components || []).map((x) =>
      String(typeof x === "string" ? x : x?.name || "").toLowerCase(),
    );
    if (candComponents.some((x) => issueComponents.has(x))) {
      score += 0.1;
      reasons.push("shared component");
    }

    // Open issues are more useful duplicates than closed ones.
    const status = c?.status?.name || c?.status || "";
    if (isOpen(status)) {
      score += 0.1;
      reasons.push("still open");
    }

    return {
      key: c?.key || "",
      summary: c?.summary || "",
      status: String(status || ""),
      score: Math.round(Math.min(1, Math.max(0, score)) * 100) / 100,
      reasons,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

// Keyword -> label rules. Checked against summary + description, lowercased.
export const LABEL_RULES = {
  crash: "crash",
  crashes: "crash",
  crashed: "crash",
  slow: "performance",
  performance: "performance",
  lag: "performance",
  timeout: "performance",
  login: "auth",
  auth: "auth",
  authentication: "auth",
  password: "auth",
  signin: "auth",
  "sign-in": "auth",
  ui: "ui",
  css: "ui",
  layout: "ui",
  button: "ui",
  api: "api",
  endpoint: "api",
  docs: "docs",
  documentation: "docs",
  payment: "billing",
  billing: "billing",
  invoice: "billing",
  checkout: "billing",
  security: "security",
  vulnerability: "security",
  xss: "security",
  csrf: "security",
};

// Suggest labels for an issue. Always includes "triage-reviewed". Max 5 labels.
export function suggestLabels(issue) {
  const text = `${issue?.summary || ""} ${issue?.description || ""}`.toLowerCase();
  const labels = new Set();
  for (const [keyword, label] of Object.entries(LABEL_RULES)) {
    if (text.includes(keyword)) labels.add(label);
    if (labels.size >= 4) break; // room for the mandatory triage-reviewed label
  }
  labels.add("triage-reviewed");
  return [...labels].slice(0, 5);
}

// A Forge app is itself a Jira user (accountType "app"). The trigger runs
// as the app, so the app's own comments are owner signals that point back
// at the app — KAN-7 was auto-assigned to TriageMate itself on 2026-12-07
// because the site had only one real user and the app's comments were the
// only signals. Never treat the app account as an owner candidate.
// appAccountId is the app's own accountId when known (from /rest/api/3/myself
// as the app); accountType "app" alone is enough when it is present.
export function isAppAccount(user, appAccountId) {
  if (!user) return false;
  if (user.accountType === 'app') return true;
  if (appAccountId && user.accountId === appAccountId) return true;
  return false;
}

// Rank owner candidates from triage signals.
// signals: [{ accountId, displayName, similarAssigned, similarCommented, openWorkload, teamMatch }]
// Returns [{ accountId, displayName, score, reasons[] }] sorted by score desc.
export function rankOwnerCandidates(signals) {
  const ranked = (signals || []).map((s) => {
    const similarAssigned = Number(s?.similarAssigned || 0);
    const similarCommented = Number(s?.similarCommented || 0);
    const openWorkload = Number(s?.openWorkload || 0);
    const teamMatch = Boolean(s?.teamMatch);
    const reasons = [];
    let score = 0;

    // Worked on similar issues before — strongest signal.
    score += Math.min(similarAssigned, 5) * 2;
    if (similarAssigned > 0) reasons.push(`assigned to ${similarAssigned} similar issue${similarAssigned === 1 ? "" : "s"}`);
    // Commented on similar issues — knows the area.
    score += Math.min(similarCommented, 5) * 1;
    if (similarCommented > 0) reasons.push(`commented on ${similarCommented} similar issue${similarCommented === 1 ? "" : "s"}`);
    // On the same team as the issue's component/project team.
    if (teamMatch) {
      score += 2;
      reasons.push("on the owning team");
    }
    // Busy people are less available: penalise open workload above 5.
    const overload = Math.max(0, openWorkload - 5);
    score -= Math.min(overload, 5) * 0.5;
    if (overload > 0) reasons.push(`${openWorkload} open issues already`);

    return {
      accountId: s?.accountId || "",
      displayName: s?.displayName || s?.accountId || "",
      score: Math.round(score * 100) / 100,
      reasons,
    };
  });

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

// Draft a first response for the reporter.
// triage: { duplicates?: [{ key, score }], owner?: { displayName }, labels?: string[] }
export function draftFirstResponse(issue, triage = {}) {
  const reporter = issue?.reporter?.displayName || issue?.reporter || "there";
  const summary = issue?.summary || "";
  const key = issue?.key || "";
  const duplicates = (triage?.duplicates || []).filter((d) => d.score >= 0.6);
  const owner = triage?.owner;
  const labels = triage?.labels || [];

  const lines = [];
  lines.push(`Hi ${reporter}, thanks for reporting this.`);
  lines.push("");
  lines.push(`We've picked up "${summary}"${key ? ` (${key})` : ""} for triage.`);
  if (duplicates.length > 0) {
    const top = duplicates[0];
    lines.push(
      `This looks like it may be a duplicate of ${top.key}${duplicates.length > 1 ? ` (and ${duplicates.length - 1} other similar issue${duplicates.length - 1 === 1 ? "" : "s"})` : ""} — we're checking whether it's the same problem.`,
    );
  }
  if (owner?.displayName) {
    const why = owner.reasons?.length ? ` (${owner.reasons.join("; ")})` : "";
    lines.push(`Suggested owner: ${owner.displayName}${why}.`);
  }
  if (labels.length > 0) {
    lines.push(`Labels suggested: ${labels.join(", ")}.`);
  }
  lines.push("");
  lines.push("Next steps:");
  lines.push("- Confirm whether this matches the linked issue above, if one is listed.");
  lines.push("- The suggested owner will take a look and confirm the priority.");
  lines.push("- A human will confirm this triage shortly.");
  return lines.join("\n");
}

// Thresholds shared by the backend pipeline and the panel UI. They live
// here, in the pure module, so the browser bundle (src/panel.js) can use
// them without importing ./autotriage.js, which pulls in @forge/api —
// the CLI bundles the panel resource for the web, and @forge/api requires
// Node core modules (fs, path, async_hooks) that webpack cannot resolve
// there (deploy failed on this 2026-12-07, see BUILD_LOG).
// Link threshold is 0.6, not 0.8: scoreCandidates() is Jaccard-based, so
// realistic near-duplicates land at 0.5-0.7 (identical text is needed to
// reach 0.8+); 0.6 matches the duplicate filter draftFirstResponse()
// itself uses, so the comment and the link agree.
export const DUPLICATE_LINK_THRESHOLD = 0.6;
export const ASSIGN_THRESHOLD = 0.7;
