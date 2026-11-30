"""Opt-in verification against the disposable MySQL server's existing sys.version view."""

import os
from time import monotonic

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.exc import DBAPIError

from app.api.routes import query as upstream
from app.workflows.text2sql import QueryPlan
from text2sql_gateway.gateway import Policy, _make_app, _verified_schema


def test_mysql_gateway_with_the_real_least_privilege_account(monkeypatch):
    url = os.environ.get("RAG_TEXT2SQL_MYSQL_FIXTURE_URL")
    if not url:
        pytest.skip("Requires the isolated MySQL fixture account")
    policy = Policy.model_validate({
        "tenantId": "fixture-tenant",
        "projectId": "fixture-project",
        "sourceId": "fixture-sys",
        "tables": {"version": ["mysql_version", "sys_version"]},
        "functions": ["SUM", "LENGTH"], "maxRows": 2, "timeoutSeconds": 1,
    })
    engine = create_engine(url)
    plans = []
    candidate = {"sql": "SELECT mysql_version, sys_version FROM version WHERE mysql_version <> 'fixture-no-match'"}

    async def plan(question, schema, dialect, **kwargs):
        plans.append((schema, dialect))
        return QueryPlan(action="execute", sql=candidate["sql"])

    monkeypatch.setattr(upstream, "generate_plan", plan)
    try:
        with TestClient(_make_app(policy, "mysql-fixture", engine, _verified_schema)) as api:
            request_headers = {
                "Authorization": "Bearer mysql-fixture",
                "X-RAG-Text2SQL-Scope": policy.fingerprint(),
            }
            request_body = {"question": "read authorized fixture", "max_rows": 2, "session_id": "scoped-query"}
            assert api.head("/api/v1/query", headers=request_headers).status_code == 204
            result = api.post("/api/v1/query", headers=request_headers, json=request_body)

            # A bounded read over synthetic digit groups exercises the actual MySQL timer.
            digits = " UNION ALL ".join(f"SELECT {i} AS d" for i in range(10))
            aliases = tuple(f"n{i}" for i in range(9))
            joins = "".join(f" CROSS JOIN digits AS {n}" for n in aliases)
            counts = " + ".join(f"{n}.d" for n in aliases)
            candidate["sql"] = (
                f"WITH digits AS ({digits}) SELECT SUM({counts} + LENGTH(version.mysql_version)) "
                f"AS total FROM version{joins}"
            )
            started = monotonic()
            slow = api.post("/api/v1/query", headers=request_headers, json=request_body)
            assert slow.status_code == 504, slow.text
            assert slow.json() == {"detail": {"code": "query_timeout"}}
            assert monotonic() - started < 5
            assert len(plans) == 2

        with TestClient(_make_app(policy, "mysql-fixture", engine, _verified_schema)) as api:
            manual = {"sql": "SELECT mysql_version, sys_version FROM version WHERE mysql_version <> 'manual-check'", "max_rows": 2}
            checked = api.post("/api/v1/query/sql/preview", headers=request_headers, json=manual)
            assert checked.status_code == 200, checked.text
            actual = api.post(
                "/api/v1/query/sql/execute",
                headers=request_headers,
                json={**checked.json(), "session_id": "scoped-manual-query"},
            )
            assert actual.status_code == 200, actual.text
            assert actual.json()["mode"] == "manual_sql"
            assert actual.json()["row_count"] == 1
            assert actual.json()["parameters"] == {"rag_value_0": "manual-check"}
            assert len(plans) == 2

        with engine.connect() as connection, pytest.raises(DBAPIError) as refused:
            connection.exec_driver_sql("SELECT table_name FROM sys.schema_table_statistics LIMIT 1")
        assert refused.value.orig.args[0] == 1142
        assert result.status_code == 200, result.text
        assert result.headers["X-RAG-Text2SQL-Scope"] == policy.fingerprint()
        table = result.json()
        assert table["columns"] == ["mysql_version", "sys_version"]
        assert table["row_count"] == 1
        assert ":rag_value_0" in table["sql"]
        assert table["parameters"] == {"rag_value_0": "fixture-no-match"}
        assert table["result_sets"][0]["parameters"] == table["parameters"]
        assert table["rows"][0]["mysql_version"]
        assert table["rows"][0]["sys_version"]
        assert plans[0][1] == "mysql"
        assert [row["name"] for row in plans[0][0]] == ["version"]
        assert {column["name"] for column in plans[0][0][0]["columns"]} == {"mysql_version", "sys_version"}
    finally:
        engine.dispose()
