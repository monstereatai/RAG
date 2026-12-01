#!/usr/bin/env node
/**
 * 原文第6章全量发布验收 — 可本地执行的证据采集。
 * live IM / 真机安装 / 运行中的问答服务缺环境时如实 blocked，不冒充通过。
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRagApiEnv } from './lib/load-rag-api-env.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ragApi = join(__dirname, '..');
const repoRoot = join(ragApi, '../..');
const adminWeb = join(repoRoot, 'apps/admin-web');
const evidenceDir = join(
  repoRoot,
  'plan/enterprise-agent-workspace/evidence',
);
const reportJsonFull = join(evidenceDir, 'chapter6-release-acceptance.json');
const reportMdFull = join(
  repoRoot,
  'plan/enterprise-agent-workspace/chapter6-release-acceptance.md',
);
const reportJsonIm = join(evidenceDir, 'chapter6-im-acceptance.json');
const reportMdIm = join(
  repoRoot,
  'plan/enterprise-agent-workspace/chapter6-im-acceptance.md',
);

function run(cwd, cmd, args, timeoutMs = 120_000) {
  const started = Date.now();
  const result = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    env: process.env,
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    exitCode: result.status ?? 1,
    ms: Date.now() - started,
    stdoutTail: (result.stdout ?? '').slice(-1500),
    stderrTail: (result.stderr ?? '').slice(-800),
  };
}

const envMap = loadRagApiEnv(ragApi);
function envPresent(key) {
  return Boolean(envMap[key]);
}

// Stream Client alone is enough to attempt live; TEST_CONVERSATION_ID optional
// (filled from dingtalk-group-at-live.json after true group @).
const hasDingTalkBot =
  envPresent('DINGTALK_CLIENT_ID') && envPresent('DINGTALK_CLIENT_SECRET');
const hasWeComCallback =
  envPresent('WECOM_CORP_ID') &&
  envPresent('WECOM_SECRET') &&
  envPresent('WECOM_TOKEN') &&
  (envPresent('WECOM_AES_KEY') || envPresent('WECOM_ENCODING_AES_KEY')) &&
  envPresent('WECOM_TEST_CHAT_ID');
const hasWeComAibot =
  envPresent('WECOM_BOT_ID') && envPresent('WECOM_BOT_SECRET');
const hasWeComBot = hasWeComAibot || hasWeComCallback;
const hasDingTalkOutbound =
  envPresent('DINGTALK_WEBHOOK_URL') && envPresent('DINGTALK_SECRET');

function liveSmokePassed(fileName) {
  const p = join(evidenceDir, fileName);
  if (!existsSync(p)) return false;
  try {
    const body = JSON.parse(readFileSync(p, 'utf8'));
    return body.status === 'passed';
  } catch {
    return false;
  }
}

function liveGroupAtPassed(fileName, transport) {
  const p = join(evidenceDir, fileName);
  if (!existsSync(p)) return false;
  try {
    const body = JSON.parse(readFileSync(p, 'utf8'));
    return body.status === 'passed' && body.transport === transport;
  } catch {
    return false;
  }
}

const wecomSubscribeOk = liveSmokePassed(
  'wecom-aibot-subscribe-live-smoke.json',
);
const wecomGroupAtOk = liveGroupAtPassed(
  'wecom-group-at-live.json',
  'wecom_aibot_ws',
);
const wecomLiveOk = wecomSubscribeOk && wecomGroupAtOk;
const dingtalkStreamLiveOk = liveSmokePassed(
  'dingtalk-stream-open-live-smoke.json',
);
const dingtalkGroupAtOk = liveGroupAtPassed(
  'dingtalk-group-at-live.json',
  'dingtalk_stream',
);
const dingtalkLiveOk = dingtalkStreamLiveOk && dingtalkGroupAtOk;

/** @type {Array<{id:string,title:string,kind:'run'|'blocked'|'im_live',blocker?:string,cwd?:string,cmd?:string,args?:string[],liveOk?:boolean}>} */
const scenarios = [
  {
    id: 'qa_chat',
    title: '普通问答',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/agent-core/input-governance-router.spec.ts',
      'src/modules/chat/conversation-prefs.service.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'workbench_layout',
    title: '工作台布局',
    kind: 'run',
    cwd: adminWeb,
    cmd: 'pnpm',
    args: [
      'exec',
      'vitest',
      'run',
      'src/pages/qa-ops/workbench/use-workbench-layout.spec.tsx',
      'src/pages/qa-ops/workbench/workbench-state.spec.tsx',
    ],
  },
  {
    id: 'files_tasks',
    title: '文件与任务',
    kind: 'run',
    cwd: adminWeb,
    cmd: 'pnpm',
    args: [
      'exec',
      'vitest',
      'run',
      'src/pages/qa-ops/workbench/artifact-preview.spec.tsx',
      'src/pages/qa-ops/workbench/workbench-tasks.spec.ts',
      'src/pages/qa-ops/workbench/task-progress-panel.spec.tsx',
    ],
  },
  {
    id: 'digital_employees',
    title: '数字员工',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/agent-core/effective-authorization.service.spec.ts',
      'src/modules/agent-core/principal.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'enterprise_group',
    title: '一个总群',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/group-audience.spec.ts',
      'src/modules/enterprise-collaboration/channel-adapter-contract.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'commerce',
    title: '电商录入与分析',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/commerce-ops-skills.spec.ts',
      'src/modules/enterprise-collaboration/shop-sync-engine.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'analytics',
    title: '数据分析',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/batch5-contracts.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'rd_project',
    title: '产研项目',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/agent-core/checkpoint-recovery.spec.ts',
      'src/modules/workflow/workspace-command-log.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'ops',
    title: '智能运维',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/batch6-contracts.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'dingtalk',
    title: '钉钉',
    // Never pass on unit tests alone — require Stream live smoke + group-at.
    kind: 'im_live',
    liveOk: dingtalkLiveOk,
    blocker: dingtalkLiveOk
      ? undefined
      : dingtalkStreamLiveOk
        ? 'stream smoke passed; need dingtalk-group-at-live.json (真群 @)'
        : hasDingTalkBot
          ? 'ClientId present; live Stream smoke not passed (npm run smoke:dingtalk:stream)'
          : hasDingTalkOutbound
            ? 'outbound webhook present; inbound ClientId/Secret missing — live @ group blocked'
            : 'DingTalk bot credentials missing',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/dingtalk-bot-adapter.spec.ts',
      'src/modules/enterprise-collaboration/dingtalk-stream-session.spec.ts',
      'src/modules/enterprise-collaboration/channel-stream-session.spec.ts',
      'src/providers/notify/dingtalk.provider.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'wecom',
    title: '企业微信',
    // Never pass on unit tests alone — require subscribe + group-at live evidence.
    kind: 'im_live',
    liveOk: wecomLiveOk,
    blocker: wecomLiveOk
      ? undefined
      : wecomSubscribeOk
        ? 'subscribe passed; need wecom-group-at-live.json (真群 @ + respondSent)'
        : hasWeComBot
          ? hasWeComAibot
            ? 'WECOM_BOT_* present; live aibot smoke not passed (npm run smoke:wecom:aibot)'
            : 'callback creds present; live acceptance still needs smoke/group evidence'
          : 'WeCom BotID/Secret or Token/AES callback credentials missing',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/wecom-bot-adapter.spec.ts',
      'src/modules/enterprise-collaboration/wecom-aibot-session.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'cross_channel',
    title: '跨渠道',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/channel-batch4-contracts.spec.ts',
      'src/modules/enterprise-collaboration/channel-webhook-security.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'security',
    title: '安全',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npm',
    args: ['run', 'test:o10-security'],
  },
  {
    id: 'long_task',
    title: '长任务',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/agent-core/checkpoint-recovery.spec.ts',
      'src/modules/agent-core/side-effect-receipt.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'proactive',
    title: '主动执行',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/batch5-contracts.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'memory_skills',
    title: '记忆与 Skills',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/batch5-contracts.spec.ts',
      'src/modules/enterprise-collaboration/batch7-extensibility.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
  {
    id: 'native_desktop',
    title: '原生桌面',
    kind: 'run',
    cwd: ragApi,
    cmd: 'node',
    args: ['scripts/n09-local-os-acceptance.mjs'],
  },
  {
    id: 'engineering_quality',
    title: '工程质量',
    kind: 'run',
    cwd: ragApi,
    cmd: 'npx',
    args: [
      'jest',
      'src/modules/enterprise-collaboration/batch6-contracts.spec.ts',
      '--runInBand',
      '--no-coverage',
    ],
  },
];

const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const onlyIds = onlyArg
  ? onlyArg
      .slice('--only='.length)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  : null;
const selected = onlyIds
  ? scenarios.filter((s) => onlyIds.includes(s.id))
  : scenarios;
if (onlyIds && selected.length === 0) {
  console.error(
    JSON.stringify({
      error: 'no_scenarios_matched',
      only: onlyIds,
      known: scenarios.map((s) => s.id),
    }),
  );
  process.exit(2);
}

const startedAt = new Date().toISOString();
const results = [];

for (const scenario of selected) {
  if (scenario.kind === 'blocked' || scenario.kind === 'im_live') {
    // Always run fixture contracts when listed; IM live only passes with smoke evidence.
    let fixture = null;
    if (scenario.cmd && scenario.cwd) {
      fixture = run(scenario.cwd, scenario.cmd, scenario.args ?? []);
    }
    const livePassed = scenario.kind === 'im_live' && scenario.liveOk === true;
    if (livePassed && fixture && fixture.exitCode === 0) {
      results.push({
        id: scenario.id,
        title: scenario.title,
        status: 'passed',
        exitCode: 0,
        ms: fixture.ms,
        note: 'live smoke evidence passed + fixture/unit contracts passed',
      });
      continue;
    }
    results.push({
      id: scenario.id,
      title: scenario.title,
      status: 'blocked',
      blocker: scenario.blocker,
      fixtureExitCode: fixture?.exitCode,
      fixtureMs: fixture?.ms,
      note:
        fixture && fixture.exitCode === 0
          ? 'fixture/unit contracts passed; live acceptance blocked'
          : undefined,
    });
    continue;
  }

  const outcome = run(scenario.cwd, scenario.cmd, scenario.args ?? []);
  results.push({
    id: scenario.id,
    title: scenario.title,
    status: outcome.exitCode === 0 ? 'passed' : 'failed',
    exitCode: outcome.exitCode,
    ms: outcome.ms,
    stdoutTail: outcome.stdoutTail,
    stderrTail: outcome.stderrTail,
  });
}

const finishedAt = new Date().toISOString();
const summary = {
  passed: results.filter((r) => r.status === 'passed').length,
  failed: results.filter((r) => r.status === 'failed').length,
  blocked: results.filter((r) => r.status === 'blocked').length,
};
const imOnly = Boolean(onlyIds);
const reportJson = imOnly ? reportJsonIm : reportJsonFull;
const reportMd = imOnly ? reportMdIm : reportMdFull;
const report = {
  chapter: 6,
  title: imOnly ? 'IM 场景验收（子集）' : '全量发布验收场景',
  only: onlyIds,
  startedAt,
  finishedAt,
  summary,
  env: {
    hasDingTalkBot,
    hasWeComBot,
    hasWeComAibot,
    hasWeComCallback,
    hasDingTalkOutbound,
    wecomSubscribeOk,
    wecomGroupAtOk,
    wecomLiveOk,
    dingtalkStreamLiveOk,
    dingtalkGroupAtOk,
    dingtalkLiveOk,
    ragApiHealth: 'not_probed_in_runner',
  },
  results,
  rule: 'blocked ≠ passed; unrun ≠ passed',
};

mkdirSync(evidenceDir, { recursive: true });
writeFileSync(reportJson, `${JSON.stringify(report, null, 2)}\n`);

const md = [
  imOnly ? '# 第6章 IM 场景验收（子集）' : '# 第6章全量发布验收',
  '',
  `执行时间：${startedAt} → ${finishedAt}`,
  '',
  `汇总：passed **${summary.passed}** / failed **${summary.failed}** / blocked **${summary.blocked}**（共 ${results.length}）`,
  '',
  '| 场景 | 状态 | 说明 |',
  '| --- | --- | --- |',
  ...results.map((r) => {
    const detail =
      r.status === 'blocked'
        ? r.blocker + (r.note ? `；${r.note}` : '')
        : r.status === 'passed'
          ? r.note
            ? r.note
            : `exit 0 (${r.ms}ms)`
          : `exit ${r.exitCode}`;
    return `| ${r.title} | ${r.status} | ${detail.replace(/\|/g, '/')} |`;
  }),
  '',
  imOnly
    ? '机器可读报告：`plan/enterprise-agent-workspace/evidence/chapter6-im-acceptance.json`'
    : '机器可读报告：`plan/enterprise-agent-workspace/evidence/chapter6-release-acceptance.json`',
  '',
  '规则：blocked / 未运行不得记为通过。',
  '',
];
writeFileSync(reportMd, md.join('\n'));

console.log(
  JSON.stringify(
    {
      reportJson,
      reportMd,
      summary,
      failed: results.filter((r) => r.status === 'failed').map((r) => r.id),
    },
    null,
    2,
  ),
);
process.exit(summary.failed > 0 ? 1 : 0);
