import { buildApprovalDetailView } from './approval-detail-view';
import {
  aggregateFileCenter,
  assertOriginalStorageCapability,
  buildArtifactVersionPair,
  buildDeliveryManifest,
  chooseTrustedPreviewer,
} from './unified-file-center';
import { buildUnifiedVerificationView } from './unified-verification-view';

describe('K03–K09 contracts', () => {
  it('covers approval detail, files, preview, storage, versions, delivery, verification', () => {
    const detail = buildApprovalDetailView({
      approvalId: 'a1',
      impactObject: 'sale:S1',
      before: { amount: 1 },
      after: { amount: 2 },
      evidenceIds: ['e1'],
      paramVersion: 'v1',
    });
    expect(detail.paramVersion).toBe('v1');

    const files = aggregateFileCenter([
      {
        id: 'f2',
        source: 'artifact',
        version: '2',
        filename: 'a.md',
        mimeType: 'text/markdown',
      },
      {
        id: 'f1',
        source: 'attachment',
        version: '1',
        filename: 'x.png',
        mimeType: 'image/png',
      },
    ]);
    expect(files[0]?.id).toBe('f1');
    expect(chooseTrustedPreviewer(files[0]!).previewer).toBe('image');
    expect(assertOriginalStorageCapability({ objectStorageConfigured: false }).blocker).toBeTruthy();
    expect(
      buildArtifactVersionPair({ base: files[0]!, head: files[1]! }).sameFamily,
    ).toBe(false);
    expect(
      buildDeliveryManifest({
        artifacts: files,
        version: 'v9',
        approvalId: 'a1',
        verificationId: 'ver1',
      }).artifactIds,
    ).toHaveLength(2);
    expect(
      buildUnifiedVerificationView({
        verificationId: 'ver1',
        domain: 'ecommerce',
        status: 'passed',
        summary: 'ok',
        fields: { shopId: 's1' },
      }).fields.shopId,
    ).toBe('s1');
  });
});
