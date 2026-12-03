import { RetrievalPolicyService } from './retrieval-policy.service';

describe('RetrievalPolicyService query budget', () => {
  it('keeps the original query, removes normalized duplicates, and caps at four', () => {
    const plan = new RetrievalPolicyService().build('Ａ  原始问题', {
      action: 'retrieve',
      domain: 'internal',
      contextMode: 'mixed',
      standaloneQuery: ' A 原始问题 ',
      subQueries: ['子问题一', '子问题二', '子问题三'],
      taskType: 'lookup',
      needsGraph: false,
      entities: [],
      filters: {},
    });

    expect(plan.queries).toEqual([
      { text: 'Ａ  原始问题', kind: 'original', weight: 1 },
      { text: '子问题一', kind: 'sub_query', weight: 0.7 },
      { text: '子问题二', kind: 'sub_query', weight: 0.7 },
      { text: '子问题三', kind: 'sub_query', weight: 0.7 },
    ]);
  });
});
