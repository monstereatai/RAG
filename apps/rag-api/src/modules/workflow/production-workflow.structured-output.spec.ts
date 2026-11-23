import {
  parseStructuredRoleFallback,
  parseStructuredRoleResponse,
} from './production-workflow.structured-output';
import { roleModelSchema, roleSchema } from './production-workflow.shared';

const validRoleOutput = {
  summary: '后端契约审查结论',
  deliverables: [
    {
      type: 'review',
      title: '接口契约报告',
      markdown: `# 接口契约报告\n\n${'已根据现有证据核对接口边界。'.repeat(2)}`,
    },
  ],
  claims: [],
  issues: [],
  downstreamRisks: [],
  riskLevel: 'low',
  readyForApproval: false,
  lowCodeSchemas: [],
};

describe('parseStructuredRoleFallback', () => {
  it('keeps string rule and check descriptions as records before strict validation', () => {
    const output = parseStructuredRoleFallback(
      JSON.stringify({
        summary: '后端契约审查结论',
        deliverables: [
          {
            type: 'review',
            title: '接口契约报告',
            markdown: `# 接口契约报告\n\n${'已根据现有证据核对接口边界。'.repeat(2)}`,
          },
        ],
        claims: [],
        issues: [],
        downstreamRisks: [],
        riskLevel: 'low',
        readyForApproval: false,
        lowCodeSchemas: [
          {
            schemaVersion: 1,
            role: 'backend',
            kind: 'apiSchema',
            title: '接口契约',
            rules: ['调用接口必须携带活动 id'],
            checks: ['重复提交保持幂等'],
          },
        ],
      }),
      'frontend',
    );

    expect(output.lowCodeSchemas[0].rules).toEqual([
      { description: '调用接口必须携带活动 id' },
    ]);
    expect(output.lowCodeSchemas[0].checks).toEqual([
      { description: '重复提交保持幂等' },
    ]);
  });

  it('wraps a single note and normalizes missing or invalid schema roles', () => {
    const output = parseStructuredRoleFallback(
      JSON.stringify({
        summary: '岗位产物归一化结论',
        deliverables: [
          {
            type: 'review',
            title: '岗位契约报告',
            markdown: `# 岗位契约报告\n\n${'已核对岗位产物的结构边界。'.repeat(2)}`,
          },
        ],
        claims: [],
        issues: [],
        downstreamRisks: [],
        riskLevel: 'low',
        readyForApproval: false,
        lowCodeSchemas: [
          {
            schemaVersion: 1,
            kind: 'apiSchema',
            title: '缺少岗位的接口契约',
            notes: '补充调用方约束',
          },
          {
            schemaVersion: 1,
            role: 'fullstack',
            kind: 'acceptanceSchema',
            title: '非法岗位的验收契约',
            notes: ['保留数组格式'],
          },
          {
            schemaVersion: 1,
            role: 'design',
            kind: 'pageSchema',
            title: '有效岗位的页面契约',
          },
        ],
      }),
      'qa',
    );

    expect(output.lowCodeSchemas?.map(({ role }) => role)).toEqual([
      'qa',
      'qa',
      'design',
    ]);
    expect(output.lowCodeSchemas?.[0].notes).toEqual(['补充调用方约束']);
    expect(output.lowCodeSchemas?.[1].notes).toEqual(['保留数组格式']);
  });

  it('still rejects unrelated type violations', () => {
    expect(() =>
      parseStructuredRoleFallback(
        JSON.stringify({
          summary: 42,
          deliverables: [],
          claims: [],
          issues: [],
          downstreamRisks: [],
          riskLevel: 'low',
          readyForApproval: false,
          lowCodeSchemas: [],
        }),
        'backend',
      ),
    ).toThrow();
  });
});

describe('parseStructuredRoleResponse', () => {
  it('accepts string rule/check items from the model, normalizes, then applies the strict schema', () => {
    const modelOutput = roleModelSchema.parse({
      ...validRoleOutput,
      lowCodeSchemas: [
        {
          schemaVersion: 1,
          role: 'backend',
          kind: 'apiSchema',
          title: '接口契约',
          rules: ['调用接口必须携带活动 id'],
          checks: ['重复提交保持幂等'],
        },
      ],
    });

    expect(() => roleSchema.parse(modelOutput)).toThrow();

    const output = parseStructuredRoleResponse(
      { parsed: modelOutput, raw: { text: '' } },
      'backend',
    );

    expect(output.lowCodeSchemas?.[0].rules).toEqual([
      { description: '调用接口必须携带活动 id' },
    ]);
    expect(output.lowCodeSchemas?.[0].checks).toEqual([
      { description: '重复提交保持幂等' },
    ]);
    expect(() => roleSchema.parse(output)).not.toThrow();
  });

  it('uses tool call args when structured parsing returned null and content is empty', () => {
    const output = parseStructuredRoleResponse(
      {
        parsed: null,
        raw: {
          text: '',
          tool_calls: [{ name: 'extract', args: validRoleOutput }],
        },
      },
      'backend',
    );

    expect(output).toMatchObject(validRoleOutput);
  });

  it('supports OpenAI tool calls in additional kwargs', () => {
    const output = parseStructuredRoleResponse(
      {
        parsed: null,
        raw: {
          text: '',
          additional_kwargs: {
            tool_calls: [
              {
                function: {
                  name: 'extract',
                  arguments: JSON.stringify(validRoleOutput),
                },
              },
            ],
          },
        },
      },
      'backend',
    );

    expect(output).toMatchObject(validRoleOutput);
  });

  it('reports when neither tool call args nor text content was returned', () => {
    expect(() =>
      parseStructuredRoleResponse(
        { parsed: null, raw: { text: '', tool_calls: [] } },
        'backend',
      ),
    ).toThrow('tool_calls 参数和文本内容均为空');
  });
});
