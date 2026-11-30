import React from 'react';
import { useModel } from '@umijs/max';
import { useQaOpsController } from './qa-ops-controller';
import { QaOpsView } from './qa-ops-view';
import type { ConversationDraftScope } from './workbench/use-conversation-draft';

const ScopedQaOps = ({ scope }: { scope?: ConversationDraftScope }) => (
  <QaOpsView {...useQaOpsController(scope)} />
);

const QaOps: React.FC = () => {
  const { initialState } = useModel('@@initialState');
  const user = initialState?.currentUser;
  const scope = user?.id === undefined
    ? undefined
    : { userId: user.id, tenantId: user.tenantId };
  return <ScopedQaOps key={JSON.stringify(scope)} scope={scope} />;
};

export default QaOps;
