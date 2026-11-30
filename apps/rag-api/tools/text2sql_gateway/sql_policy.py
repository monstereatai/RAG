"""Read-only SQL authorization at the RAG gateway's database boundary."""

from collections.abc import Iterable, Mapping
import re

from sqlglot import exp, parse, parse_one
from sqlglot.errors import ParseError, SqlglotError, TokenError
from sqlglot.optimizer.qualify import qualify
from sqlglot.optimizer.scope import Scope, traverse_scope

from app.domain.sql_guard import SQLValidationError, validate_select


class ScopeDenied(ValueError):
    """The SQL cannot be proven to stay inside the configured source scope."""


class InvalidQuery(ScopeDenied):
    """The submitted candidate SQL could not be parsed."""


# Gateway policy can grant a subset of these read-only expression functions.
READ_ONLY_FUNCTIONS = frozenset({
    "ABS", "AVG", "CASE", "CAST", "CEIL", "COALESCE", "CONCAT", "COUNT",
    "DATE", "DATE_ADD", "DATE_DIFF", "DATE_SUB", "DAY", "EXISTS", "EXTRACT",
    "FLOOR", "GREATEST", "IF", "LEAST", "LENGTH", "LOWER", "MAX", "MIN",
    "MONTH", "NULLIF", "ROUND", "SUBSTRING", "SUM", "TIME_TO_STR",
    "TIMESTAMP_TRUNC", "TRIM", "UPPER", "YEAR",
})


_NAMED_PARAMETER = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\Z")
_FORBIDDEN_NODES = (
    exp.Into,
    exp.Lock,
    exp.Parameter,
    exp.SessionParameter,
    exp.Hint,
    exp.Command,
    exp.Values,
    exp.Lateral,
    exp.Dot,
)
_READ_QUERIES = (exp.Select, exp.Union, exp.Intersect, exp.Except)


def _column_names(columns: Iterable[str]) -> frozenset[str]:
    if isinstance(columns, str):
        raise ScopeDenied("The source column policy is invalid.")
    try:
        names = frozenset(columns)
    except TypeError:
        raise ScopeDenied("The source column policy is invalid.") from None
    if not names or any(not isinstance(name, str) or not name or name == "*" for name in names):
        raise ScopeDenied("The source column policy is invalid.")
    return names


def _policy_schema(allowed_tables: Mapping[str, Iterable[str]]) -> dict[str, frozenset[str]]:
    if not allowed_tables or any(not isinstance(name, str) or not name or "." in name for name in allowed_tables):
        raise ScopeDenied("The source table policy is invalid.")
    return {table: _column_names(columns) for table, columns in allowed_tables.items()}


def _validate_nodes(query: exp.Expression, functions: frozenset[str]) -> None:
    for node in query.walk():
        if isinstance(node, _FORBIDDEN_NODES):
            raise ScopeDenied("Unsupported SQL operation.")
        if isinstance(node, exp.Table):
            if not isinstance(node.this, exp.Identifier) or node.db or node.catalog:
                raise ScopeDenied("Only local, named source relations are permitted.")
            if any(value is not None for key, value in node.args.items() if key not in {"this", "alias", "db", "catalog"}):
                raise ScopeDenied("Unsupported table modifier.")
        if isinstance(node, exp.Column) and (node.db or node.catalog):
            raise ScopeDenied("Only local source columns are permitted.")
        if isinstance(node, exp.Join) and node.method.upper() == "NATURAL":
            raise ScopeDenied("Joins must declare their authorized columns.")
        if isinstance(node, exp.Func) and not isinstance(node, (exp.And, exp.Or)):
            name = node.name if isinstance(node, exp.Anonymous) else node.sql_name()
            if name.upper() not in functions:
                raise ScopeDenied("A SQL function is outside the source allowlist.")
        if isinstance(node, exp.Star) and not (
            isinstance(node.parent, exp.Count) and node.parent.this is node and not any(node.args.values())
        ):
            raise ScopeDenied("Select explicit authorized columns instead of wildcards.")
        if isinstance(node, exp.Placeholder) and not _NAMED_PARAMETER.fullmatch(node.name):
            raise ScopeDenied("Only named bound parameters are permitted.")


def _validate_sources(query: exp.Expression, schema: Mapping[str, frozenset[str]]) -> None:
    scopes = list(traverse_scope(query))
    selected_tables: set[int] = set()
    has_authorized_relation = False
    for scope in scopes:
        if not isinstance(scope.expression, _READ_QUERIES):
            raise ScopeDenied("Unsupported derived relation.")
        for node, source in scope.selected_sources.values():
            if isinstance(node, exp.Table):
                selected_tables.add(id(node))
            if isinstance(source, exp.Table):
                if source.name not in schema:
                    raise ScopeDenied("A table is outside the source allowlist.")
                has_authorized_relation = True
            elif not isinstance(source, Scope):
                raise ScopeDenied("Unsupported source relation.")
    if any(id(table) not in selected_tables for table in query.find_all(exp.Table)):
        raise ScopeDenied("An unresolved source relation is not authorized.")
    if not has_authorized_relation:
        raise ScopeDenied("The query must read an authorized source relation.")


def _validate_columns(
    query: exp.Expression,
    schema: Mapping[str, frozenset[str]],
    dialect: str,
) -> None:
    qualified = qualify(
        query.copy(),
        dialect=dialect,
        schema={table: dict.fromkeys(columns, "UNKNOWN") for table, columns in schema.items()},
        expand_stars=False,
        infer_schema=False,
        validate_qualify_columns=True,
    )
    for scope in traverse_scope(qualified):
        for column in scope.columns:
            resolved_scope = scope
            source = resolved_scope.sources.get(column.table)
            while source is None and resolved_scope.parent and resolved_scope.can_be_correlated:
                resolved_scope = resolved_scope.parent
                source = resolved_scope.sources.get(column.table)
            if isinstance(source, exp.Table) and column.name in schema.get(source.name, ()):
                continue
            if isinstance(source, Scope) and column.name in source.expression.named_selects:
                continue
            raise ScopeDenied("A column could not be resolved to the authorized scope.")


def validate_scoped_select(
    sql: str,
    max_rows: int,
    allowed_tables: Mapping[str, Iterable[str]],
    allowed_functions: Iterable[str],
    dialect: str = "mysql",
) -> str:
    """Authorize all SQL sources and references, then return bounded SQL for the driver."""
    if not isinstance(sql, str) or not 0 < len(sql) <= 16_384:
        raise ScopeDenied("The SQL statement length is invalid.")
    schema = _policy_schema(allowed_tables)
    if isinstance(allowed_functions, str):
        raise ScopeDenied("The source function policy is invalid.")
    try:
        functions = frozenset(name.upper() for name in allowed_functions)
    except (AttributeError, TypeError):
        raise ScopeDenied("The source function policy is invalid.") from None
    if not functions.issubset(READ_ONLY_FUNCTIONS):
        raise ScopeDenied("The source function policy contains a non-read-only function.")
    try:
        statements = parse(sql, read=dialect)
    except (ParseError, TokenError) as error:
        raise InvalidQuery("SQL syntax could not be parsed.") from error
    except RecursionError as error:
        raise ScopeDenied("SQL structure exceeds the parser budget.") from error
    if len(statements) != 1 or not isinstance(statements[0], exp.Select):
        raise ScopeDenied("Only one SELECT is permitted.")
    try:
        safe_sql = validate_select(sql, dialect, max_rows)
        query = parse_one(safe_sql, read=dialect)
        _validate_nodes(query, functions)
        _validate_sources(query, schema)
        _validate_columns(query, schema, dialect)
        return query.sql(dialect=dialect, comments=False)
    except (SQLValidationError, SqlglotError, RecursionError) as error:
        raise ScopeDenied("SQL validation failed for the authorized source.") from error
