import {
  referenceExcerpt,
  referenceLabel,
  RETRY_AS_NEW_TURN_LABEL,
} from './qa-ops-view-utils';

describe('qa-ops-view-utils (B14)', () => {
  it('prefers citation labels and safe excerpts', () => {
    expect(
      referenceLabel({
        id: '1',
        docId: 'doc-1',
        chunkIndex: 0,
        content: 'x',
        citationLabel: '活动规则.pdf',
      }),
    ).toBe('活动规则.pdf');
    expect(
      referenceExcerpt({
        id: '1',
        docId: 'doc-1',
        chunkIndex: 0,
        content: 'a'.repeat(200),
      }).endsWith('…'),
    ).toBe(true);
    expect(RETRY_AS_NEW_TURN_LABEL).toContain('追加新轮次');
  });
});
