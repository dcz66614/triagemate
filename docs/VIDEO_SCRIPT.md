# TriageMate — demo video script (under 5 minutes)

Target length: **4:45–5:00**. Public on YouTube, unlisted is NOT enough —
Devpost requires a public video. Record at 1080p, capture the browser window
only (no desktop notifications), and narrate each step as you do it. Show the
app working in the first 60 seconds — judges are not required to watch past
five minutes.

What you need before recording: Sam's Jira Cloud dev site (Standard or
Premium trial, Rovo included) with TriageMate installed, 2–3 test users, and
one existing issue to duplicate against (see `docs/SAM_CHECKLIST.md` step 4).
Rehearse once end-to-end; the trigger fires on issue creation, so a failed
take costs a new issue each time — keep spare issues ready.

## Shot list

### 0:00–0:20 — The problem: the triage queue
- **Visual:** Jira board / backlog with a pile of untriaged issues (use the
  sample project; 10+ open issues, no assignee, no labels).
- **Narration:** "Every new Jira issue lands in the same queue. Someone has
  to read it, check whether it was already reported, guess the right labels,
  find who should own it, and write a first reply. TriageMate does all four
  the moment the issue is created."

### 0:20–1:30 — Create a new issue live, trigger runs
- **Visual:** Click **Create** in Jira. Fill in a summary that deliberately
  overlaps an existing issue, e.g. "Login page crashes on Safari after
  password reset" when "Login crashes on Safari" already exists. Add a
  one-sentence description, pick the component, leave assignee and labels
  empty. Click **Create**.
- **Narration:** "I am creating this exactly as a reporter would — no
  assignee, no labels. TriageMate's trigger fires on issue creation."
- **Visual:** Cut to `forge logs` (or the issue's Activity feed) for 5–10
  seconds showing the triage run completing. Do NOT linger on logs.
- **Narration:** "Within seconds it searches for duplicates, picks labels,
  finds the best owner from who worked on similar issues, and drafts a
  first response."

### 1:30–3:00 — Show the triaged issue
- **Visual:** Refresh/open the new issue. Point at each change in turn:
  1. **Labels applied** — `crash`, `auth`, `triage-reviewed` on the issue.
  2. **Duplicate linked** — the "is duplicated by / duplicates" link to the
     existing issue, with the match score visible in the TriageMate panel.
  3. **Owner assigned, with reason** — assignee set, panel shows why
     ("assigned to 2 similar issues; commented on 1 similar issue").
  4. **Draft comment** — the posted first-response comment from TriageMate.
- **Narration:** "Labels, a linked duplicate, an owner chosen for a stated
  reason — not a black box — and a draft reply the assignee can edit before
  it goes out. Everything the trigger did is shown in the TriageMate panel,
  with scores and reasons."
- **Visual:** Open the TriageMate issue panel; scroll through duplicates,
  labels, owner, draft.

### 3:00–4:00 — Rovo chat: ask TriageMate
- **Visual:** Open Rovo chat on the same issue. Ask, verbatim:
  1. "Who should own this issue?"
  2. "Find duplicates of this issue"
- **Narration:** "The same triage brain is also a Rovo agent. It answers
  from the Teamwork Graph — who worked on similar issues, their teams, and
  their current workload — instead of guessing from the issue text alone."
- **Visual:** Show each answer arriving; highlight the named owner and the
  duplicate list matching what the trigger found.

### 4:00–4:45 — Issue panel re-run
- **Visual:** In the TriageMate panel, click **Re-run triage**. Show the
  panel refreshing with an updated timestamp.
- **Narration:** "If the issue changes — new description, new comments —
  re-run triage from the panel. It runs the same pipeline as the trigger,
  so the panel and the automatic triage can never disagree."

### 4:45–5:00 — Close: category + bonuses entered
- **Visual:** Static end card (record as a slide, 15 seconds):
  "TriageMate — Apps for Software Teams. Entered for Best Agents and Best
  Teamwork Graph integration. Codegeist 2026."
- **Narration:** "TriageMate. Built for Apps for Software Teams, entered
  for the Best Agents and Best Teamwork Graph integration bonuses."

## Footage: live site vs code

| Shot | Needs Sam's live Jira site? |
| --- | --- |
| 0:00–0:20 backlog | Yes — real Jira backlog |
| 0:20–1:30 create + trigger | Yes — live create, live trigger |
| 1:30–3:00 triaged issue + panel | Yes — live issue view |
| 3:00–4:00 Rovo chat | Yes — live Rovo (needs Standard/Premium trial) |
| 4:00–4:45 panel re-run | Yes — live panel |
| 4:45–5:00 end card | No — static slide, can be made now |

Nothing in the video can be faked from code alone: every demo beat needs
the installed app on a live site. If Rovo is unavailable on the day, cut
the 3:00–4:00 segment and extend the panel walkthrough — do NOT screen
-record code and narrate over it as a substitute for the Rovo segment.

## Recording checklist
- [ ] Dev site up, TriageMate installed, Rovo working
- [ ] 2–3 test users exist and have prior issues/comments (owner signals need history)
- [ ] One pre-existing issue that the demo issue will duplicate
- [ ] Browser zoom 100%, notifications off, no personal tabs visible
- [ ] One full rehearsal; keep the rehearsal issues (they prove the trigger works)
- [ ] Final take under 5:00, exported 1080p, uploaded public to YouTube
