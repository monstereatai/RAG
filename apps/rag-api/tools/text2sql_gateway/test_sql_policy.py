"""Fixture-only tests of the gateway authorization boundary."""

import pytest
from sqlalchemy import create_engine

from app.infrastructure.query_executor import execute_readonly
from text2sql_gateway.sql_policy import ScopeDenied, validate_scoped_select

SCHEMA = {
    "sales_view": {"sale_id", "sold_at", "amount_minor"},
    "product_view": {"sale_id", "title"},
}
FUNCTIONS = {"COUNT", "SUM", "COALESCE", "EXISTS"}


def validate(sql: str, *, dialect: str = "mysql") -> str:
    return validate_scoped_select(sql, 5, SCHEMA, FUNCTIONS, dialect=dialect)


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT SUM(s.amount_minor) AS total FROM sales_view AS s",
        """
        WITH daily(amount) AS (SELECT amount_minor FROM sales_view)
        SELECT COALESCE(SUM(d.amount), 0) AS total FROM daily AS d
        """,
        """
        SELECT s.sale_id FROM sales_view AS s
        WHERE EXISTS (SELECT 1 FROM product_view AS p WHERE p.sale_id = s.sale_id)
        """,
        "SELECT COUNT(*) AS n FROM sales_view",
        "SELECT title FROM product_view ORDER BY title",
        "SELECT a.sale_id FROM sales_view AS a JOIN product_view AS b USING (sale_id)",
    ],
)
def test_authorized_aliases_ctes_columns_and_functions(sql):
    assert validate(sql).endswith("LIMIT 5")


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT sale_id FROM payroll_view",
        "SELECT sale_id FROM another_schema.sales_view",
        "SELECT another_schema.sales_view.sale_id FROM sales_view",
        "SELECT disallowed_column FROM sales_view",
        "SELECT COUNT(disallowed_column) FROM sales_view",
        "SELECT s.sale_id FROM sales_view AS s ORDER BY s.disallowed_column",
        "WITH a AS (SELECT disallowed_column FROM sales_view) SELECT a.disallowed_column FROM a",
        "WITH sales_view AS (SELECT sale_id FROM payroll_view) SELECT sale_id FROM sales_view",
        "SELECT s.sale_id FROM sales_view AS s WHERE s.sale_id IN (SELECT sale_id FROM payroll_view)",
        "SELECT s.sale_id FROM sales_view AS s JOIN product_view AS p ON p.disallowed_column = s.sale_id",
        "SELECT sale_id FROM sales_view JOIN product_view ON sales_view.sale_id = product_view.sale_id",
        "SELECT sales_view.sale_id FROM sales_view NATURAL JOIN product_view",
        "SELECT MIN(amount_minor) FROM sales_view",
        "SELECT another_schema.SUM(amount_minor) FROM sales_view",
        "SELECT * FROM sales_view",
        "SELECT s.* FROM sales_view AS s",
        "SELECT 1",
        "SELECT sale_id FROM sales_view WHERE sale_id = ?",
        "DELETE FROM sales_view",
        "SELECT sale_id FROM sales_view; SELECT title FROM product_view",
    ],
)
def test_rejects_unauthorized_references_statements_and_input(sql):
    with pytest.raises(ScopeDenied):
        validate(sql)


def test_returns_bounded_sql_and_strips_comments():
    assert validate("SELECT sale_id /* informational */ FROM sales_view LIMIT 90") == (
        "SELECT sale_id FROM sales_view LIMIT 5"
    )


def test_named_parameter_remains_bound_on_actual_fixture_read():
    engine = create_engine("sqlite://")
    try:
        with engine.begin() as connection:
            connection.exec_driver_sql("CREATE TABLE sales_view (sale_id INTEGER, sold_at TEXT, amount_minor INTEGER)")
            connection.exec_driver_sql("INSERT INTO sales_view VALUES (1, '2026-11-27', 500), (2, '2026-11-27', 400)")
        sql = validate(
            "SELECT SUM(s.amount_minor) AS total FROM sales_view AS s WHERE s.sale_id = :sale",
            dialect="sqlite",
        )
        assert ":sale" in sql
        assert execute_readonly(engine, sql, 5, 2, {"sale": 2}) == (
            ["total"], [{"total": 400}], False
        )
    finally:
        engine.dispose()


def test_admin_configuration_cannot_enable_non_read_only_functions():
    with pytest.raises(ScopeDenied):
        validate_scoped_select("SELECT SLEEP(1) AS value FROM sales_view", 2, SCHEMA, ["SLEEP"])
