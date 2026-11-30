import type { OperationsTarget } from './ProjectOperations';

export type OperationsRoute = OperationsTarget & { projectId: string };

const shared = /^\/\?collaborationProject=([a-zA-Z0-9_-]{1,64})&operationsAlert=([a-f0-9]{64})&operationsGroup=([a-zA-Z0-9_-]{1,64})$/;
const privateRun = /^\/\?collaborationProject=([a-zA-Z0-9_-]{1,64})&operationsRun=([a-zA-Z0-9_-]{1,64})(?:&operationsEvidence=([a-f0-9]{64}))?$/;

const incident = /^\/\?collaborationProject=([a-zA-Z0-9_-]{1,64})&operationsIncident=([a-f0-9]{64})$/;

export function operationsLink(link: string): OperationsRoute | undefined {
  const alert = shared.exec(link);
  if (alert) return { projectId: alert[1], shareId: alert[2], groupId: alert[3] };
  const current = incident.exec(link);
  if (current) return { projectId: current[1], incidentId: current[2] };
  const run = privateRun.exec(link);
  if (run) return { projectId: run[1], runId: run[2], evidenceId: run[3] };
}
