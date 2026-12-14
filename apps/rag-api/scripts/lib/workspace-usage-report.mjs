export function rate(value) {
  if (value == null || !value.trim()) return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error('Invalid token rate');
  return n;
}

export function costExpressions(inputRate, outputRate) {
  return {
    values: [rate(inputRate), rate(outputRate)],
    sql: `CASE
      WHEN "costUsd" > 0 THEN "costUsd"::numeric
      WHEN "costUsd" IS DISTINCT FROM 0 AND "costUsd" IS NOT NULL THEN NULL
      WHEN "inputTokenCount" >= 0 AND "outputTokenCount" >= 0
       AND "inputTokenCount" + "outputTokenCount" > 0
       AND (coalesce("tokenCount",0) = 0 OR "tokenCount" = "inputTokenCount" + "outputTokenCount")
       AND ("inputTokenCount" = 0 OR $1::numeric > 0)
       AND ("outputTokenCount" = 0 OR $2::numeric > 0)
      THEN ("inputTokenCount" * $1::numeric + "outputTokenCount" * $2::numeric) / 1000
    END`,
  };
}

export async function report(db, env) {
  const { sql, values } = costExpressions(
    env.LANGFUSE_INPUT_COST_USD_PER_1K,
    env.LANGFUSE_OUTPUT_COST_USD_PER_1K,
  );
  const tenants = new Map();
  const rows = async (query, params) => {
    const result = await db.query(query, params);
    return result.rows.map(({ tenant, ...fields }) => {
      if (!tenants.has(tenant)) tenants.set(tenant, tenants.size + 1);
      return { tenant: tenants.get(tenant), ...fields };
    });
  };
  return {
    runs: await rows(
      `WITH priced AS (SELECT "tenantId","userId",mode,route,status,"costUsd",${sql} AS usd FROM agent_runs)
      SELECT "tenantId" tenant,
        dense_rank() over(partition by "tenantId" order by "userId") AS employee,
        mode,route,status,count(*)::int AS runs,
        count(*) filter(where "costUsd">0)::int AS recorded,
        count(*) filter(where usd is not null and coalesce("costUsd",0)=0)::int AS estimated,
        count(*) filter(where usd is null)::int AS unknown,
        sum(usd) AS known_usd
      FROM priced GROUP BY "tenantId","userId",mode,route,status ORDER BY 1,2,3,4,5`,
      values,
    ),
    queries: await rows(`SELECT "tenantId" tenant,mode,
      count(*)::int AS queries,count(*) filter(where refused)::int AS refused,
      count(*) filter(where "hasAnswer")::int AS answered,
      count(*) filter(where "citationCount">0)::int AS cited,
      round(avg("latencyMs")) AS avg_ms,percentile_disc(0.95) within group(order by "latencyMs") AS p95_ms
      FROM query_logs GROUP BY "tenantId",mode ORDER BY 1,2`),
    dispatches: await rows(`SELECT "tenantId" tenant,
      CASE WHEN "projectId" is not null THEN dense_rank() over(partition by "tenantId" order by "projectId") END project,
      dense_rank() over(partition by "tenantId" order by "agentId") agent,
      "agentVersion",status,count(*)::int AS dispatches
      FROM enterprise_agent_dispatches GROUP BY "tenantId","projectId","agentId","agentVersion",status ORDER BY 1,2,3,4,5`),
    retention:
      await rows(`SELECT "tenantId" tenant, kind, count(*)::int AS records,
      count(*) filter(where expiry <= now())::int AS expired,
      count(*) filter(where expiry is null)::int AS indefinite
      FROM (SELECT "tenantId",'attachment' AS kind,"expiresAt" AS expiry FROM group_attachments
        UNION ALL SELECT "tenantId",'open_upload',"expiresAt" FROM group_attachment_uploads WHERE status='open'
        UNION ALL SELECT "tenantId",'notification',NULL FROM employee_notifications) items
      GROUP BY "tenantId",kind ORDER BY 1,2`),
    knowledge: await rows(`WITH checks AS (
      SELECT d."tenantId", CASE
        WHEN d."projectId" IS NULL THEN 'missing_project'
        WHEN nullif(d."indexGeneration"::text,'') IS NULL THEN 'missing_generation'
        WHEN b.n=0 THEN 'no_active_binding'
        WHEN b.n>1 THEN 'multiple_bindings'
        WHEN b.linked THEN 'linked'
        ELSE 'requires_access_review' END AS reason
      FROM documents_meta d CROSS JOIN LATERAL (
        SELECT count(*) AS n, bool_or(EXISTS(
          SELECT 1 FROM knowledge_base_documents l WHERE l."tenantId"=d."tenantId"
          AND l."knowledgeBaseId"=k.id AND l."docId"=d."docId"
          AND l."indexGeneration"=d."indexGeneration" AND l."linkStatus"='active')) AS linked
        FROM business_project_knowledge_bases p JOIN enterprise_knowledge_bases k
          ON k."tenantId"=p."tenantId" AND k.id=p."knowledgeBaseId" AND k.status='active'
        JOIN business_projects pr ON pr."tenantId"=p."tenantId" AND pr.id=p."projectId" AND pr.status='active'
        WHERE p.status='active' AND p."tenantId"=d."tenantId" AND p."projectId"::text=d."projectId"::text
      ) b)
      SELECT "tenantId" tenant,reason,count(*)::int AS documents
      FROM checks GROUP BY "tenantId",reason ORDER BY 1,2`),
  };
}
