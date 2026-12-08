import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractKeywords,
  buildDedupeJql,
  scoreCandidates,
  suggestLabels,
  rankOwnerCandidates,
  draftFirstResponse,
  isAppAccount,
} from "../src/triage.js";

describe("extractKeywords", () => {
  it("removes stopwords and lowercases", () => {
    const keywords = extractKeywords("The login page crashes when the user clicks submit");
    assert.deepEqual(keywords, ["login", "page", "crashes", "user", "clicks", "submit"]);
  });

  it("dedupes and caps at max", () => {
    const keywords = extractKeywords("crash crash crash login login", 2);
    assert.deepEqual(keywords, ["crash", "login"]);
  });

  it("returns [] for empty input", () => {
    assert.deepEqual(extractKeywords(""), []);
    assert.deepEqual(extractKeywords(null), []);
  });
});

describe("buildDedupeJql", () => {
  it("builds a project-scoped text search", () => {
    const jql = buildDedupeJql("PROJ", ["login", "crash"]);
    assert.match(jql, /project = PROJ/);
    assert.match(jql, /text ~ "login"/);
    assert.match(jql, /text ~ "crash"/);
  });

  it("throws without a project key", () => {
    assert.throws(() => buildDedupeJql("", ["login"]), /projectKey/);
  });
});

describe("scoreCandidates", () => {
  const issue = {
    key: "PROJ-1",
    summary: "Login page crashes on submit",
    description: "Clicking submit on the login page crashes the browser tab",
    projectKey: "PROJ",
    components: ["Auth"],
    status: "Open",
  };

  it("scores an identical summary higher than an unrelated issue", () => {
    const scored = scoreCandidates(issue, [
      { key: "PROJ-9", summary: "Login page crashes on submit", description: "Submit crashes the browser tab", projectKey: "PROJ", components: ["Auth"], status: "Open" },
      { key: "PROJ-10", summary: "Add dark mode to settings", description: "Users want a dark theme toggle", projectKey: "PROJ", components: ["Settings"], status: "Open" },
    ]);
    assert.equal(scored[0].key, "PROJ-9");
    assert.equal(scored[1].key, "PROJ-10");
    assert.ok(scored[0].score > scored[1].score);
    assert.ok(scored[0].score >= 0.6, `identical issue should score >= 0.6, got ${scored[0].score}`);
  });

  it("sorts descending and keeps scores in 0..1", () => {
    const scored = scoreCandidates(issue, [
      { key: "PROJ-11", summary: "Unrelated billing question", description: "Invoice address wrong", projectKey: "OTHER", status: "Done" },
      { key: "PROJ-12", summary: "Login page crashes", description: "", projectKey: "PROJ", status: "To Do" },
    ]);
    assert.ok(scored.every((s) => s.score >= 0 && s.score <= 1));
    assert.ok(scored[0].score >= scored[1].score);
  });
});

describe("suggestLabels", () => {
  it("a login page crash gets auth + crash labels", () => {
    const labels = suggestLabels({ summary: "Login page crash", description: "The login page crashes after entering a password" });
    assert.ok(labels.includes("auth"), `expected auth in ${labels}`);
    assert.ok(labels.includes("crash"), `expected crash in ${labels}`);
    assert.ok(labels.includes("triage-reviewed"));
  });

  it("always includes triage-reviewed and caps at 5", () => {
    const labels = suggestLabels({ summary: "Slow API login crash security payment docs ui", description: "" });
    assert.ok(labels.includes("triage-reviewed"));
    assert.ok(labels.length <= 5);
  });
});

describe("rankOwnerCandidates", () => {
  it("higher similarAssigned wins", () => {
    const ranked = rankOwnerCandidates([
      { accountId: "a1", displayName: "Alice", similarAssigned: 1, similarCommented: 0, openWorkload: 2, teamMatch: false },
      { accountId: "b2", displayName: "Bob", similarAssigned: 4, similarCommented: 1, openWorkload: 3, teamMatch: false },
    ]);
    assert.equal(ranked[0].accountId, "b2");
    assert.equal(ranked[1].accountId, "a1");
  });

  it("penalises heavy open workload", () => {
    const ranked = rankOwnerCandidates([
      { accountId: "a1", displayName: "Alice", similarAssigned: 2, similarCommented: 0, openWorkload: 2, teamMatch: false },
      { accountId: "b2", displayName: "Bob", similarAssigned: 2, similarCommented: 0, openWorkload: 12, teamMatch: false },
    ]);
    assert.equal(ranked[0].accountId, "a1");
  });
});

describe("isAppAccount", () => {
  it("flags accountType app", () => {
    assert.equal(isAppAccount({ accountId: "x", accountType: "app" }, null), true);
  });

  it("flags the app's own accountId even without accountType", () => {
    assert.equal(isAppAccount({ accountId: "app-1" }, "app-1"), true);
  });

  it("passes real users through", () => {
    assert.equal(isAppAccount({ accountId: "u1", accountType: "atlassian" }, "app-1"), false);
    assert.equal(isAppAccount({ accountId: "u1" }, null), false);
    assert.equal(isAppAccount(null, "app-1"), false);
  });
});

describe("draftFirstResponse", () => {
  it("names the duplicate key when score >= 0.6", () => {
    const draft = draftFirstResponse(
      { key: "PROJ-1", summary: "Login page crashes on submit", reporter: { displayName: "Rita" } },
      {
        duplicates: [{ key: "PROJ-9", score: 0.8 }],
        owner: { displayName: "Bob", reasons: ["assigned to 2 similar issues"] },
        labels: ["auth", "crash", "triage-reviewed"],
      },
    );
    assert.match(draft, /PROJ-9/);
    assert.match(draft, /Bob/);
    assert.match(draft, /human will confirm/);
  });

  it("omits duplicates below 0.6", () => {
    const draft = draftFirstResponse(
      { key: "PROJ-1", summary: "Login page crashes on submit", reporter: { displayName: "Rita" } },
      { duplicates: [{ key: "PROJ-9", score: 0.4 }] },
    );
    assert.doesNotMatch(draft, /PROJ-9/);
  });
});
