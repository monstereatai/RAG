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
  it('normalizes object issues and downstream risks to text', () => {
    const modelOutput = roleModelSchema.parse({
      ...validRoleOutput,
      issues: [{ title: '需要确认', description: '确定上线时间' }],
      downstreamRisks: [{ risk: '范围变化', message: '可能影响联调排期' }],
    });

    const output = parseStructuredRoleResponse(
      { parsed: modelOutput, raw: { text: '' } },
      'backend',
    );

    expect(output.issues).toEqual(['需要确认：确定上线时间']);
    expect(output.downstreamRisks).toEqual(['范围变化：可能影响联调排期']);
    expect(() => roleSchema.parse(output)).not.toThrow();
  });

  it('demotes unknown claim status values to pending confirmation', () => {
    const modelOutput = roleModelSchema.parse({
      ...validRoleOutput,
      claims: [
        {
          statement: '需要业务确认的模型推断',
          evidenceIds: [],
          status: 'verified',
        },
      ],
    });

    const output = parseStructuredRoleResponse(
      { parsed: modelOutput, raw: { text: '' } },
      'backend',
    );

    expect(output.claims[0].status).toBe('pending_confirmation');
    expect(() => roleSchema.parse(output)).not.toThrow();
  });

  it('normalizes a single component object into the strict component array', () => {
    const modelOutput = roleModelSchema.parse({
      ...validRoleOutput,
      lowCodeSchemas: [
        {
          schemaVersion: 1,
          role: 'backend',
          kind: 'pageSchema',
          title: '页面结构',
          components: { id: 'hero', type: 'banner', name: '活动主视觉' },
        },
      ],
    });

    const output = parseStructuredRoleResponse(
      { parsed: modelOutput, raw: { text: '' } },
      'backend',
    );

    expect(output.lowCodeSchemas?.[0].components).toEqual([
      { id: 'hero', type: 'banner', name: '活动主视觉' },
    ]);
    expect(() => roleSchema.parse(output)).not.toThrow();
  });

  it('normalizes keyed component maps and supplies their keys as ids', () => {
    const modelOutput = roleModelSchema.parse({
      ...validRoleOutput,
      lowCodeSchemas: [
        {
          schemaVersion: 1,
          role: 'frontend',
          kind: 'pageSchema',
          title: '活动页',
          components: {
            hero: { type: 'banner', name: '活动主视觉' },
            cta: { type: 'button', name: '立即参与' },
          },
        },
      ],
    });

    const output = parseStructuredRoleResponse(
      { parsed: modelOutput, raw: { text: '' } },
      'frontend',
    );

    expect(output.lowCodeSchemas?.[0].components).toEqual([
      { id: 'hero', type: 'banner', name: '活动主视觉' },
      { id: 'cta', type: 'button', name: '立即参与' },
    ]);
    expect(() => roleSchema.parse(output)).not.toThrow();
  });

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

  it('falls back to valid response text when tool call arguments are malformed', () => {
    const output = parseStructuredRoleResponse(
      {
        parsed: null,
        raw: {
          text: JSON.stringify(validRoleOutput),
          additional_kwargs: {
            tool_calls: [
              {
                function: {
                  name: 'extract',
                  arguments: '{"summary":',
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
