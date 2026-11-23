import assert from 'node:assert/strict';
import test from 'node:test';
import { getReadyCodeZipArtifacts } from '../lib/types/client/task-center-artifacts.js';

test('only ready code ZIPs are exposed to Coding and QA task forms', () => {
  const artifacts = getReadyCodeZipArtifacts([
    {
      id: 'frontend-zip',
      title: 'React 活动页 v1',
      filename: 'react-page-v1.zip',
      status: 'ready',
      kind: 'code',
      metadata: { target: 'react-page' },
    },
    {
      id: 'backend-zip',
      title: 'NestJS API v1',
      filename: 'nestjs-api-v1.zip',
      status: 'ready',
      kind: 'code',
      metadata: { target: 'nestjs-api' },
    },
    { id: 'schema', filename: 'activity-schema.json', status: 'ready', kind: 'json' },
    { id: 'queued', filename: 'react-page-v2.zip', status: 'queued', kind: 'code' },
    { id: 'not-zip', filename: 'source.txt', status: 'ready', kind: 'code' },
  ]);

  assert.deepEqual(artifacts.map(({ id, target }) => [id, target]), [
    ['frontend-zip', 'react-page'],
    ['backend-zip', 'nestjs-api'],
  ]);
});
