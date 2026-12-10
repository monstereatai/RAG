export function getV2ContextRequirements(taskType?: string, objective = '') {
  const requestsWorkflow =
    /(?:创建|启动|发起|执行|开启|开始|运行).{0,12}(?:工作流|流程)|(?:工作流|流程).{0,12}(?:评审|审批|创建|启动|发起|执行)|发起.*(?:评审|审批)|(?:start|launch|create|run|execute).{0,16}workflow/i.test(
      objective,
    );
  const requestsResearch =
    /(?:对比|比对|比较|研究|调研|分析|评估|归纳|总结|竞品|优缺点|差异|research|compare|analy[sz]e)/i.test(
      objective,
    );
  const autoRoutesToWorkflow = !taskType && requestsWorkflow;
  const combinesWorkflow =
    taskType === 'multi_agent' && requestsWorkflow && requestsResearch;

  return {
    projectId:
      taskType === 'workflow' || autoRoutesToWorkflow || combinesWorkflow,
    artifactId: taskType === 'coding_task',
  };
}
