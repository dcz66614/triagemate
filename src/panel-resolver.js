// TriageMate panel resolver (backend only).
//
// Split out of src/panel.js on 2026-12-07: the panel file holds the UI Kit
// frontend, which the CLI bundles for the web, and it must never import
// backend modules. The resolver definitions used to live at the bottom of
// panel.js with an import of ./autotriage.js, which pulls in @forge/api —
// and @forge/api requires Node core modules (fs, path, async_hooks) that
// webpack cannot resolve in a web bundle, so `forge deploy` failed at the
// bundling step with "Can't resolve 'fs'". All backend work for the panel
// lives here, bundled for Node; the frontend reaches it through
// invoke('getTriageRecord' | 'rerunTriage') from @forge/bridge.
// (The split follows the PACKAGING CAVEAT that was written at the top of
// panel.js when it was built.)
import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { runTriageForIssue } from './autotriage.js';

const resolver = new Resolver();

resolver.define('getTriageRecord', async ({ payload }) => {
  const issueKey = payload?.issueKey;
  if (!issueKey) return { record: null };
  const record = await kvs.get(`triage:${issueKey}`);
  return { record: record || null };
});

resolver.define('rerunTriage', async ({ payload }) => {
  const issueKey = payload?.issueKey;
  if (!issueKey) {
    throw new Error('rerunTriage: issueKey is required');
  }
  // Same pipeline as the avi:jira:created:issue trigger (shared logic).
  const record = await runTriageForIssue(issueKey);
  return { record: record || null };
});

export const rerunTriage = resolver.getDefinitions();
