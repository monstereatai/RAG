from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool
from sqlalchemy.exc import OperationalError

from app.api.routes import query as upstream
from app.workflows.text2sql import QueryPlan
from text2sql_gateway.gateway import Policy, _make_app, _require_grants

import pytest


@pytest.fixture
def policy():
    return Policy.model_validate({
        "tenantId": "tenant-01", "projectId": "project-01", "sourceId": "paid-01",
        "tables": {"authorized_sales": ["region", "amount"]},
        "functions": ["SUM"], "maxRows": 2, "timeoutSeconds": 1,
    })


@pytest.fixture
def protected(policy, monkeypatch):
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    with engine.begin() as connection:
        connection.exec_driver_sql("CREATE TABLE sales_data (region TEXT, amount INTEGER, org TEXT)")
        connection.exec_driver_sql("CREATE TABLE unlisted_sales (region TEXT, amount INTEGER)")
        connection.exec_driver_sql("INSERT INTO sales_data VALUES ('north', 120, 'tenant-01'), ('south', 42, 'tenant-01'), ('hidden', 999, 'other')")
        connection.exec_driver_sql(
            "CREATE VIEW authorized_sales AS SELECT region, amount FROM sales_data WHERE org = 'tenant-01'"
        )
    visible_schema = [{
        "name": "authorized_sales",
        "columns": [
            {"name": "region", "type": "TEXT", "nullable": False, "primary_key": False},
            {"name": "amount", "type": "INTEGER", "nullable": False, "primary_key": False},
        ],
        "relationships": [],
    }]
    plans = []
    executed = []
    candidate = {"sql": "SELECT region, amount FROM authorized_sales ORDER BY region"}
    original_execute = upstream.execute_readonly_via_tool

    async def plan(question, schema, dialect, **kwargs):
        plans.append((question, schema, dialect))
        return QueryPlan(action="execute", sql=candidate["sql"])

    def execute(engine, sql, max_rows, timeout_seconds, parameters):
        executed.append((sql, max_rows, timeout_seconds))
        if candidate.get("driver_code"):
            raise OperationalError("fixture SQL", {}, Exception(candidate["driver_code"], "hidden diagnostic"))
        if candidate.get("wrong_columns"):
            return ["private"], [{"private": "hidden value"}], False
        return original_execute(engine, sql, max_rows, timeout_seconds, parameters)

    monkeypatch.setattr(upstream, "generate_plan", plan)
    monkeypatch.setattr(upstream, "execute_readonly_via_tool", execute)
    with TestClient(_make_app(policy, "fixture-capability", engine, lambda *_: visible_schema)) as client:
        yield client, plans, executed, candidate
    engine.dispose()


def request(client, scope, credential="fixture-capability"):
    return client.post(
        "/api/v1/query",
        headers={"Authorization": "Bearer " + credential, "X-RAG-Text2SQL-Scope": scope},
        json={"question": "authorized report", "max_rows": 10, "session_id": "fixture-run-01"},
    )


def manual_request(client, scope, operation, sql, *, credential="fixture-capability", limit=10, extra=None):
    return client.post(
        f"/api/v1/query/sql/{operation}",
        headers={"Authorization": "Bearer " + credential, "X-RAG-Text2SQL-Scope": scope},
        json={
            "sql": sql,
            "max_rows": limit,
            **({"session_id": "manual-01"} if operation == "execute" else {}),
            **(extra or {}),
        },
    )


def test_manual_preview_is_authenticated_and_does_not_execute_or_plan(policy, protected):
    client, plans, executed, _ = protected
    sql = "SELECT region FROM authorized_sales"
    for operation in ("preview", "execute"):
        assert manual_request(client, "wrong", operation, sql).status_code == 403
        assert manual_request(client, policy.fingerprint(), operation, sql, credential="wrong").status_code == 401
    preview = manual_request(client, policy.fingerprint(), "preview", sql)
    assert preview.status_code == 200
    assert preview.json() == {"sql": sql + " LIMIT 2", "max_rows": 2}
    assert preview.headers["X-RAG-Text2SQL-Scope"] == policy.fingerprint()
    assert preview.headers["Cache-Control"] == "private, no-store"
    assert plans == executed == []


def test_manual_execute_reuses_bounds_literal_binding_and_exact_evidence(policy, protected):
    client, plans, executed, _ = protected
    sql = "SELECT region, amount FROM authorized_sales WHERE region = 'north' AND amount > 10"
    preview = manual_request(client, policy.fingerprint(), "preview", sql, limit=1)
    assert preview.status_code == 200, preview.text
    result = manual_request(client, policy.fingerprint(), "execute", preview.json()["sql"], limit=1)
    assert result.status_code == 200, result.text
    data = result.json()
    assert data["status"] == "completed"
    assert data["mode"] == "manual_sql"
    assert data["session_id"] == "manual-01"
    assert data["columns"] == ["region", "amount"]
    assert data["rows"] == [{"region": "north", "amount": 120}]
    assert data["row_count"] == 1
    assert data["truncated"] is True
    assert data["parameters"] == {"rag_value_0": "north", "rag_value_1": 10}
    assert ":rag_value_0" in data["sql"]
    assert executed == [(data["sql"], 1, 1)]
    assert not plans
    assert result.headers["X-RAG-Text2SQL-Scope"] == policy.fingerprint()


@pytest.mark.parametrize(("sql", "status", "code"), [
    ("SELECT region FROM unlisted_sales", 403, "sql_scope_denied"),
    ("SELECT region FROM authorized_sales WHERE amount > :threshold", 422, "invalid_parameters"),
    ("SELECT SUM(amount) FROM authorized_sales", 422, "result_columns_require_aliases"),
    ("SELECT amount AS amount, region AS amount FROM authorized_sales", 422, "result_columns_require_aliases"),
])
def test_manual_preview_and_execute_share_validation(policy, protected, sql, status, code):
    client, plans, executed, _ = protected
    for operation in ("preview", "execute"):
        result = manual_request(client, policy.fingerprint(), operation, sql, limit=2)
        assert result.status_code == status, result.text
        assert result.json() == {"detail": {"code": code}}
    assert plans == executed == []


def test_manual_execute_rejects_preview_drift_before_the_driver(policy, protected):
    client, plans, executed, _ = protected
    original = "SELECT region FROM authorized_sales"
    approved = original + " LIMIT 2"
    assert manual_request(client, policy.fingerprint(), "execute", original, limit=2).status_code == 409
    assert manual_request(client, policy.fingerprint(), "execute", approved, limit=3).status_code == 409
    assert plans == executed == []


@pytest.mark.parametrize(("driver_code", "expected_status", "code"), [
    (1064, 422, "query_rejected"),
    (1142, 403, "database_denied"),
    (3024, 504, "query_timeout"),
])
def test_manual_execution_sanitizes_driver_error_without_repair(policy, protected, driver_code, expected_status, code):
    client, plans, executed, candidate = protected
    candidate["driver_code"] = driver_code
    result = manual_request(client, policy.fingerprint(), "execute", "SELECT region FROM authorized_sales LIMIT 2", limit=2)
    assert result.status_code == expected_status
    assert result.json() == {"detail": {"code": code}}
    assert len(executed) == 1
    assert not plans


def test_authentication_and_project_scope_precede_planner(policy, protected):
    client, plans, executed, _ = protected
    assert request(client, policy.fingerprint(), "bad").status_code == 401
    assert request(client, "not-this-scope").status_code == 403
    assert client.get("/openapi.json").status_code == 404
    assert client.get("/api/v1/schema").status_code == 404
    headers = {"Authorization": "Bearer fixture-capability", "X-RAG-Text2SQL-Scope": policy.fingerprint()}
    proof = client.head("/api/v1/query", headers=headers)
    assert proof.status_code == 204
    assert proof.content == b""
    assert proof.headers["X-RAG-Text2SQL-Scope"] == policy.fingerprint()
    assert client.head("/api/v1/query", headers={**headers, "X-RAG-Text2SQL-Scope": "unknown"}).status_code == 403
    assert client.head("/api/v1/query", headers={**headers, "Authorization": "Bearer bad"}).status_code == 401
    assert plans == executed == []


def test_uses_existing_text2sql_and_driver_with_authorized_schema(policy, protected):
    client, plans, executed, _ = protected
    response = request(client, policy.fingerprint())
    assert response.status_code == 200, response.text
    assert response.headers["X-RAG-Text2SQL-Scope"] == policy.fingerprint()
    assert response.headers["Cache-Control"] == "private, no-store"
    data = response.json()
    assert data["rows"] == [{"region": "north", "amount": 120}, {"region": "south", "amount": 42}]
    assert [table["name"] for table in plans[0][1]] == ["authorized_sales"]
    assert data["sql"] == executed[0][0]
    assert executed == [(data["sql"], 2, 1)]
    assert data["truncated"] is True


def test_binds_filter_values_and_reports_exact_executed_sql(policy, protected):
    client, _, executed, candidate = protected
    candidate["sql"] = "SELECT region, amount FROM authorized_sales WHERE region = 'north' AND amount > 10"
    response = request(client, policy.fingerprint())
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["rows"] == [{"region": "north", "amount": 120}]
    assert result["parameters"] == {"rag_value_0": "north", "rag_value_1": 10}
    assert result["sql"] == executed[0][0]
    assert ":rag_value_0" in result["sql"]


@pytest.mark.parametrize("statement", [
    "SELECT region, amount FROM unlisted_sales",
    "SELECT missing_column FROM authorized_sales",
    "SELECT RANDOM() AS value FROM authorized_sales",
])
def test_scope_denied_without_calling_database_driver(policy, protected, statement):
    client, plans, executed, candidate = protected
    candidate["sql"] = statement
    response = request(client, policy.fingerprint())
    assert len(plans) == 1
    assert not executed
    assert response.status_code == 403
    assert response.json() == {"detail": {"code": "sql_scope_denied"}}


@pytest.mark.parametrize(("driver_code", "status", "reason", "attempts"), [
    (3024, 504, "query_timeout", 1),
    (1142, 403, "database_denied", 1),
    (1064, 422, "query_rejected", 2),
])
def test_database_failures_are_sanitized_and_repair_is_bounded(policy, protected, driver_code, status, reason, attempts):
    client, plans, executed, candidate = protected
    candidate["driver_code"] = driver_code
    response = request(client, policy.fingerprint())
    assert response.status_code == status, response.text
    assert response.json() == {"detail": {"code": reason}}
    assert len(plans) == len(executed) == attempts


def test_rejects_syntax_and_response_shape_drift(policy, protected):
    client, _, executed, candidate = protected
    candidate["sql"] = "SELECT region + FROM authorized_sales"
    response = request(client, policy.fingerprint())
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "invalid_sql_syntax"}}
    assert not executed
    candidate["sql"] = "SELECT region FROM authorized_sales"
    candidate["wrong_columns"] = True
    response = request(client, policy.fingerprint())
    assert response.status_code == 502
    assert response.json() == {"detail": {"code": "invalid_result_shape"}}


def test_mysql_grants_require_exact_view_or_columns(policy):
    account = "`reader`@`%`"
    usage = "GRANT USAGE ON *.* TO " + account
    view = " ON `project_reports`.`authorized_sales` TO " + account
    _require_grants([usage, "GRANT SELECT" + view], "project_reports", policy.tables)
    _require_grants([usage, "GRANT SELECT (`region`, `amount`)" + view], "project_reports", policy.tables)
    for denied in [
        "GRANT SELECT ON `project_reports`.* TO " + account,
        "GRANT SELECT, UPDATE" + view,
        "GRANT SELECT" + view + " WITH GRANT OPTION",
        "GRANT SELECT (`region`, `amount`, `secret`)" + view,
        "GRANT SELECT (`amount`)" + view,
        "GRANT `external_role`@`%` TO " + account,
    ]:
        with pytest.raises(RuntimeError):
            _require_grants([usage, denied], "project_reports", policy.tables)
