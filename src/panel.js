// TriageMate issue panel — UI Kit 2 (@forge/react).
//
// VERIFIED AGAINST THE OFFICIAL DOCS (read 2026-12-07, see bottom of file):
// - jira:issuePanel does NOT take a `function` key. The manifest shape is:
//     jira:issuePanel:
//       - key: triage-panel
//         resource: triage-panel-ui
//         resolver:
//           function: panelResolver
//         render: native
//         title: TriageMate
//         icon: https://developer.atlassian.com/platform/forge/images/icons/issue-panel-icon.svg
//   with a `resources:` entry `- key: triage-panel-ui / path: src/panel.js`
//   and a `function:` entry `- key: panelResolver / handler: panel.rerunTriage`.
//   (Agent A owns manifest.yml — the entry as written, `function: triagePanel`
//   under jira:issuePanel, does not match the reference and must be corrected
//   to the shape above. The `storage:app` scope is also missing from the
//   manifest and is required for storage.get/set used here.)
// - Extension context via useProductContext(): context.extension.issue.key
//   (and .id) is the issue this panel is rendered on.
// - Frontend <-> backend goes through invoke() from @forge/bridge calling
//   definitions on a @forge/resolver Resolver; the resolver handler is the
//   exported `rerunTriage` below (resolver.getDefinitions()).
//
// PACKAGING CAVEAT — RESOLVED 2026-12-07: `forge deploy` failed at the
// bundling step with "Can't resolve 'fs' / 'path' / 'async_hooks' in
// node_modules/@forge/api/out/api". The failure was the reverse of the
// guessed one above: this file held BOTH the frontend and the resolver,
// and the resolver imported ./autotriage.js, which pulls in @forge/api —
// the CLI bundles the panel resource for the web, where Node core modules
// cannot resolve. Fix applied exactly as prescribed: the resolver block
// moved unchanged into src/panel-resolver.js, the manifest function
// handler now points at panel-resolver.rerunTriage, and this file holds
// only the frontend. No logic changes.
//
// This file intentionally uses React.createElement instead of JSX, so it
// parses as plain JavaScript (node --check) and needs no JSX transform
// decision from the bundler for a .js resource file.
//
// The panel never talks to Jira or Forge storage directly: the frontend
// loads the triage record and re-runs triage through the resolver in
// src/panel-resolver.js, which imports the shared pipeline from
// ./autotriage.js (no duplicated triage logic in this file).

import React from 'react';
import ForgeReconciler, {
  Text,
  Button,
  Heading,
  Section,
  Stack,
  Box,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { DUPLICATE_LINK_THRESHOLD, ASSIGN_THRESHOLD } from './triage.js';

// ---------------------------------------------------------------------------
// Frontend: UI Kit 2 component. Rendered by ForgeReconciler at the bottom.
// ---------------------------------------------------------------------------

function formatTime(iso) {
  if (!iso) return 'unknown time';
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function scoreText(score) {
  return typeof score === 'number' ? `${Math.round(score * 100)}% match` : '';
}

export function triagePanel() {
  const context = useProductContext();
  const issueKey =
    context?.extension?.issue?.key || context?.platform?.issueKey || '';
  const [record, setRecord] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState('');

  const loadRecord = React.useCallback(async () => {
    if (!issueKey) return;
    setLoading(true);
    setError('');
    try {
      const data = await invoke('getTriageRecord', { issueKey });
      setRecord(data && data.record ? data.record : null);
    } catch (e) {
      setError(`Could not load the triage record: ${e && e.message ? e.message : String(e)}`);
      setRecord(null);
    } finally {
      setLoading(false);
    }
  }, [issueKey]);

  React.useEffect(() => {
    loadRecord();
  }, [loadRecord]);

  const onRerun = async () => {
    if (!issueKey || running) return;
    setRunning(true);
    setError('');
    try {
      const data = await invoke('rerunTriage', { issueKey });
      setRecord(data && data.record ? data.record : null);
    } catch (e) {
      setError(`Re-run failed: ${e && e.message ? e.message : String(e)}`);
    } finally {
      setRunning(false);
    }
  };

  const duplicates = record?.duplicates || [];
  const labels = record?.labels || [];
  const owner = record?.owner || null;
  const draft = record?.draft || '';

  const duplicateRows =
    duplicates.length === 0
      ? [React.createElement(Text, { key: 'none' }, 'No similar issues found.')]
      : duplicates.slice(0, 5).map((d) =>
          React.createElement(
            Text,
            { key: d.key },
            `${d.key} — ${scoreText(d.score)}${d.status ? ` — ${d.status}` : ''}${
              d.reasons && d.reasons.length > 0 ? ` (${d.reasons.join('; ')})` : ''
            }${d.summary ? `: ${d.summary}` : ''}`,
          ),
        );

  const ownerBlock = !owner
    ? React.createElement(Text, null, 'No owner suggested yet.')
    : React.createElement(
        Stack,
        null,
        React.createElement(
          Text,
          null,
          `${owner.displayName}${
            owner.score >= ASSIGN_THRESHOLD ? ' (assigned — confident match)' : ''
          }`,
        ),
        owner.reasons && owner.reasons.length > 0
          ? React.createElement(Text, null, `Why: ${owner.reasons.join('; ')}`)
          : null,
      );

  return React.createElement(
    Stack,
    null,
    React.createElement(Heading, { as: 'h2' }, `TriageMate — ${issueKey || '…'}`),
    loading
      ? React.createElement(Text, null, 'Loading triage result…')
      : !record
        ? React.createElement(
            Stack,
            null,
            React.createElement(
              Text,
              null,
              'Not yet triaged. Triage runs automatically when an issue is created; use Re-run triage to run it now.',
            ),
            error ? React.createElement(Text, null, error) : null,
          )
        : React.createElement(
            Stack,
            null,
            React.createElement(
              Text,
              null,
              `Triaged at ${formatTime(record.triagedAt)}${record.linked ? ` — duplicate ${record.linkedDuplicateKey} linked.` : ''}${
                record.draftPosted ? ' Draft first response posted as a comment.' : ''
              }`,
            ),
            React.createElement(
              Section,
              null,
              React.createElement(Heading, { as: 'h3' }, 'Possible duplicates'),
              ...duplicateRows,
              duplicates.length > 0 && duplicates[0].score >= DUPLICATE_LINK_THRESHOLD
                ? React.createElement(
                    Text,
                    null,
                    `Top match ${duplicates[0].key} scored ${scoreText(duplicates[0].score)} — linked as a duplicate.`,
                  )
                : null,
            ),
            React.createElement(
              Section,
              null,
              React.createElement(Heading, { as: 'h3' }, 'Suggested labels'),
              React.createElement(
                Text,
                null,
                labels.length > 0 ? labels.join(', ') : 'None suggested.',
              ),
            ),
            React.createElement(
              Section,
              null,
              React.createElement(Heading, { as: 'h3' }, 'Suggested owner'),
              ownerBlock,
            ),
            React.createElement(
              Section,
              null,
              React.createElement(Heading, { as: 'h3' }, 'Draft first response'),
              React.createElement(
                Box,
                null,
                React.createElement(Text, null, draft || 'No draft was produced.'),
              ),
            ),
            error ? React.createElement(Text, null, error) : null,
          ),
    React.createElement(
      Button,
      { onClick: onRerun, isDisabled: running || !issueKey },
      running ? 'Re-running triage…' : 'Re-run triage',
    ),
  );
}

ForgeReconciler.render(
  React.createElement(
    React.StrictMode,
    null,
    React.createElement(triagePanel, null),
  ),
);

// Backend: resolver definitions for this panel now live in
// src/panel-resolver.js (split out 2026-12-07, see the PACKAGING CAVEAT
// at the top of this file). The frontend calls them via
// invoke('getTriageRecord' | 'rerunTriage').
