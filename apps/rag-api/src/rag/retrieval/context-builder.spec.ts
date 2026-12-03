import {
  ContextBuilder,
  retrievalProfileForTaskType,
  tokenizeForMmr,
} from './context-builder';
import type { RetrievedChunk } from '../evidence/retrieval.types';

function chunk(
  id: string,
  docId: string,
  content: string,
  totalScore: number,
): RetrievedChunk {
  return {
    id,
    docId,
    content,
    chunkIndex: Number(id.replace(/\D/g, '')) || 0,
    bm25Score: totalScore,
    cosineScore: totalScore,
    totalScore,
  };
}

describe('ContextBuilder', () => {
  it('selects adaptive retrieval profiles by query intent', () => {
    expect(retrievalProfileForTaskType('lookup').intent).toBe('lookup');
    expect(retrievalProfileForTaskType('procedure').intent).toBe('procedure');
    expect(retrievalProfileForTaskType('comparison').intent).toBe('comparison');
    expect(retrievalProfileForTaskType('synthesis').intent).toBe('generation');
  });

  it('deduplicates chunks and enforces document diversity', () => {
    const profile = {
      ...retrievalProfileForTaskType('synthesis'),
      maxChunksPerDocument: 1,
      finalTopK: 3,
    };
    const result = new ContextBuilder().build(
      [
        chunk('c1', 'd1', '章节路径：规则\n同一条活动规则', 1),
        chunk('c2', 'd1', '内容类型：接口契约\n同一条活动规则', 0.9),
        chunk('c3', 'd1', '第二条规则', 0.8),
        chunk('c4', 'd2', '其他文档证据', 0.7),
      ],
      profile,
    );

    expect(result.chunks.map((item) => item.id)).toEqual(['c1', 'c4']);
    expect(result.stats.duplicateChunksRemoved).toBe(1);
    expect(result.stats.documentLimitRemoved).toBe(1);
  });

  it('keeps stable citations while arranging strong evidence at both ends', () => {
    const profile = {
      ...retrievalProfileForTaskType('synthesis'),
      finalTopK: 4,
    };
    const result = new ContextBuilder().build(
      [
        chunk('c1', 'd1', '证据一', 1),
        chunk('c2', 'd2', '证据二', 0.9),
        chunk('c3', 'd3', '证据三', 0.8),
        chunk('c4', 'd4', '证据四', 0.7),
      ],
      profile,
    );

    expect(result.chunks.map((item) => item.id)).toEqual([
      'c1',
      'c3',
      'c4',
      'c2',
    ]);
    expect(result.context).toContain('[片段 1｜hit]');
    expect(result.context).toContain('[片段 4｜hit]');
  });

  it('uses rerank relevance and selects a distinct Chinese passage after a near duplicate', () => {
    const profile = {
      ...retrievalProfileForTaskType('lookup'),
      candidateDepth: 3,
      finalTopK: 2,
      maxChunksPerDocument: 3,
    };
    const result = new ContextBuilder().build(
      [
        {
          ...chunk(
            'c1',
            'd1',
            '活动规则：每日完成两场任务即可领取奖励。',
            0.95,
          ),
          rerankScore: 0.75,
        },
        {
          ...chunk(
            'c2',
            'd2',
            '活动规则：每日完成两场任务即可获得活动奖励。',
            0.99,
          ),
          rerankScore: 0.73,
        },
        {
          ...chunk('c3', 'd3', '活动时间：七月开放，八月结束。', 0.2),
          rerankScore: 0.72,
        },
      ],
      profile,
      '活动规则',
    );

    expect(result.chunks.map((item) => item.id)).toEqual(['c1', 'c3']);
  });

  it('falls back to totalScore when rerank scores are absent', () => {
    const profile = {
      ...retrievalProfileForTaskType('lookup'),
      candidateDepth: 2,
      finalTopK: 1,
      maxChunksPerDocument: 2,
    };
    const result = new ContextBuilder().build(
      [
        chunk('c1', 'd1', 'key low result', 0.2),
        chunk('c2', 'd2', 'key high result', 0.9),
      ],
      profile,
      'key',
    );

    expect(result.chunks.map((item) => item.id)).toEqual(['c2', 'c1']);
  });

  it('tokenizes Chinese, mixed text, conditions, negation, dates and versions', () => {
    const tokens = tokenizeForMmr(
      '仅当用户未提交 v2.1.0 版本，2026-12-03 前不得发布 OpenAI RAG 工具。',
    );

    expect([...tokens]).toEqual(
      expect.arrayContaining([
        '仅当',
        '未提',
        '不得',
        'v2.1.0',
        '2026-12-03',
        'openai',
        'rag',
      ]),
    );
    expect(tokenizeForMmr('')).toEqual(new Set());
    expect(tokenizeForMmr('法')).toEqual(new Set(['法']));
  });
});
