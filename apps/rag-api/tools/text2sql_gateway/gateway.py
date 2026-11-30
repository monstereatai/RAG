"""Dedicated project gateway for the existing Text2SQL query engine."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import re
from contextlib import asynccontextmanager
from contextvars import ContextVar
from importlib.metadata import PackageNotFoundError, version
from math import floor
from time import monotonic
from types import FunctionType
from typing import Annotated

from fastapi import FastAPI, Header, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError
from sqlglot import exp, parse_one

from app.api.routes import query as upstream
from app.domain.schemas import QueryRequest, QueryResponse, QueryResultSet
from app.infrastructure.database import get_query_engine

from .sql_policy import InvalidQuery, READ_ONLY_FUNCTIONS, ScopeDenied, validate_scoped_select

_SCOPE_HEADER = "X-RAG-Text2SQL-Scope"
SemanticId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
Identifier = Annotated[str, StringConstraints(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")]
_ACCOUNT = r"`[^`]+`@`[^`]+`"
_USAGE = re.compile(rf"GRANT USAGE ON \*\.\* TO {_ACCOUNT}", re.IGNORECASE)
_VIEW = re.compile(
    rf"GRANT SELECT(?: \((?P<columns>[^()]+)\))? ON `(?P<schema>[A-Za-z_][A-Za-z0-9_]*)`"
    rf"\.`(?P<view>[A-Za-z_][A-Za-z0-9_]*)` TO {_ACCOUNT}",
    re.IGNORECASE,
)
_TIMEOUT_CODES = {1317, 3024}
_PERMISSION_CODES = {1044, 1045, 1142, 1143, 1227}


class Policy(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    tenantId: SemanticId
    projectId: SemanticId
    sourceId: SemanticId
    tables: dict[Identifier, Annotated[list[Identifier], Field(min_length=1, max_length=200)]] = Field(
        min_length=1, max_length=50
    )
    functions: list[Identifier] = Field(max_length=100)
    maxRows: int = Field(ge=1, le=100)
    timeoutSeconds: int = Field(ge=1, le=20)

    @model_validator(mode="after")
    def unique_names(self) -> Policy:
        groups = [self.tables.keys(), self.functions, *self.tables.values()]
        if any(len(set(name.lower() for name in group)) != len(group) for group in groups):
            raise ValueError("Policy identifiers must be unique")
        if not {name.upper() for name in self.functions}.issubset(READ_ONLY_FUNCTIONS):
            raise ValueError("Policy contains a non-read-only function")
        return self

    def fingerprint(self) -> str:
        tables = [[table, sorted(columns)] for table, columns in sorted(self.tables.items())]
        payload = json.dumps(
            [self.tenantId, self.projectId, self.sourceId, tables],
            ensure_ascii=False,
            separators=(",", ":"),
        )
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()


class ScopedRequest(QueryRequest):
    model_config = ConfigDict(extra="forbid", strict=True)

    max_rows: int = Field(ge=1, le=100)
    session_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]


class ManualPreview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    sql: str = Field(min_length=1, max_length=16_384)
    max_rows: int = Field(ge=1, le=100)


class ManualExecute(ManualPreview):
    session_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]


class ScopedResultSet(QueryResultSet):
    parameters: dict[str, str | int | float | bool | None] = Field(default_factory=dict)


class ScopedResponse(QueryResponse):
    parameters: dict[str, str | int | float | bool | None] = Field(default_factory=dict)
    result_sets: list[ScopedResultSet] = Field(default_factory=list)


def _bound_filters(select: exp.Select, dialect: str, supplied: dict) -> tuple[str, dict]:
    parameters = dict(supplied)

    def bind(value):
        if not isinstance(value, exp.Literal) or not isinstance(literal := value.to_py(), (str, int)):
            return value
        name = f"rag_value_{len(parameters)}"
        while name in parameters:
            name += "_"
        parameters[name] = literal
        return exp.Placeholder(this=name)

    for node in list(select.walk()):
        if not node.find_ancestor(exp.Where, exp.Having, exp.Join):
            continue
        if isinstance(node, (exp.EQ, exp.NEQ, exp.GT, exp.GTE, exp.LT, exp.LTE, exp.Like, exp.ILike)):
            node.set("expression", bind(node.expression))
        elif isinstance(node, exp.Between):
            node.set("low", bind(node.args["low"]))
            node.set("high", bind(node.args["high"]))
        elif isinstance(node, exp.In) and node.expressions:
            node.set("expressions", [bind(value) for value in node.expressions])
    return select.sql(dialect=dialect, comments=False), parameters


def _require_grants(grants: list[str], database: str, tables: dict[str, list[str]]) -> None:
    covered: dict[str, set[str]] = {}
    for grant in grants:
        if _USAGE.fullmatch(grant):
            continue
        match = _VIEW.fullmatch(grant)
        if not match or match["schema"] != database or match["view"] not in tables:
            raise RuntimeError("MySQL account must grant SELECT only on the authorized views")
        expected = set(tables[match["view"]])
        columns = (
            {name.strip().strip("`") for name in match["columns"].split(",")}
            if match["columns"]
            else expected
        )
        if not columns or not columns.issubset(expected):
            raise RuntimeError("MySQL account grants columns outside the policy")
        covered.setdefault(match["view"], set()).update(columns)
    if covered != {name: set(columns) for name, columns in tables.items()}:
        raise RuntimeError("MySQL account lacks a required view or column grant")


def _verified_schema(engine: Engine, policy: Policy) -> list[dict]:
    database = engine.url.database
    if engine.dialect.name != "mysql" or not database or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", database):
        raise RuntimeError("A scoped MySQL schema is required")
    with engine.connect() as connection:
        grants = list(connection.exec_driver_sql("SHOW GRANTS").scalars())
        _require_grants(grants, database, policy.tables)
        views = set(inspect(connection).get_view_names(schema=database))
        if not set(policy.tables).issubset(views):
            raise RuntimeError("The authorized MySQL relations must be views")
        schema = []
        for table, allowed in policy.tables.items():
            rows = connection.execute(
                text(
                    "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE "
                    "FROM INFORMATION_SCHEMA.COLUMNS "
                    "WHERE TABLE_SCHEMA = :database AND TABLE_NAME = :view ORDER BY ORDINAL_POSITION"
                ),
                {"database": database, "view": table},
            )
            columns = [
                {"name": name, "type": kind, "nullable": nullable == "YES", "primary_key": False}
                for name, kind, nullable in rows
            ]
            if {column["name"] for column in columns} != set(allowed):
                raise RuntimeError("MySQL visible columns do not match the policy")
            schema.append({"name": table, "columns": columns, "relationships": []})
    return schema


def _bind(function, substitutions: dict):
    """Bind the upstream orchestration to private dependencies for this app."""
    bound = FunctionType(
        function.__code__, {**function.__globals__, **substitutions},
        function.__name__, function.__defaults__, function.__closure__,
    )
    bound.__kwdefaults__ = function.__kwdefaults__
    return bound


def _discard(*_args, **_kwargs):
    return None


def _error(status: int, code: str) -> HTTPException:
    return HTTPException(status, detail={"code": code})


def _make_app(policy: Policy, credential: str, engine: Engine, load_schema) -> FastAPI:
    fingerprint = policy.fingerprint()
    deadline: ContextVar[float] = ContextVar("text2sql_deadline")
    executed_evidence: ContextVar[dict] = ContextVar("text2sql_evidence")
    busy = asyncio.Lock()
    schema: list[dict] = []

    @asynccontextmanager
    async def lifespan(_app):
        try:
            schema.extend(load_schema(engine, policy))
        except (SQLAlchemyError, RuntimeError) as error:
            message = str(error) if type(error) is RuntimeError else "Scoped MySQL connection verification failed"
            raise RuntimeError(message) from None
        yield

    def scoped_select(sql: str, dialect: str, max_rows: int) -> str:
        try:
            return validate_scoped_select(sql, min(max_rows, policy.maxRows), policy.tables, policy.functions, dialect)
        except InvalidQuery:
            raise _error(422, "invalid_sql_syntax") from None
        except ScopeDenied:
            raise _error(403, "sql_scope_denied") from None

    def prepare_statement(sql, max_rows, parameters=None):
        normalized = scoped_select(sql, engine.dialect.name, max_rows)
        select = parse_one(normalized, read=engine.dialect.name)
        if not isinstance(select, exp.Select):
            raise _error(403, "sql_scope_denied")
        expected = [item.output_name for item in select.expressions]
        if not all(expected) or len(set(expected)) != len(expected):
            raise _error(422, "result_columns_require_aliases")
        bind_names = {node.name for node in select.find_all(exp.Placeholder)}
        if "" in bind_names or bind_names != set(parameters or {}):
            raise _error(422, "invalid_parameters")
        return normalized, select, expected

    def execute(db, sql, max_rows, timeout_seconds, parameters=None):
        if db is not engine:
            raise _error(503, "database_unavailable")
        normalized, select, expected = prepare_statement(sql, max_rows, parameters)
        actual_sql, bound_values = _bound_filters(select, engine.dialect.name, parameters or {})
        available = floor(deadline.get() - monotonic())
        if available < 1:
            raise _error(504, "query_timeout")
        row_limit = min(max_rows, policy.maxRows)
        try:
            columns, rows, truncated = upstream.execute_readonly_via_tool(
                engine, actual_sql, row_limit, min(timeout_seconds, policy.timeoutSeconds, available), bound_values or None
            )
        except SQLAlchemyError as exc:
            args = getattr(getattr(exc, "orig", None), "args", ())
            code = args[0] if args and type(args[0]) is int else None
            if code in _TIMEOUT_CODES:
                raise _error(504, "query_timeout") from None
            if code in _PERMISSION_CODES:
                raise _error(403, "database_denied") from None
            if code == 1064:
                # The upstream orchestrator retains its single syntax repair attempt.
                raise SQLAlchemyError("SQL syntax rejected") from None
            raise _error(503, "database_unavailable") from None
        if list(columns) != expected or len(rows) > row_limit or any(set(row) != set(expected) for row in rows):
            raise _error(502, "invalid_result_shape")
        values = [
            {
                key: str(value) if type(value) is int and abs(value) > 9007199254740991 else value
                for key, value in row.items()
            }
            for row in rows
        ]
        executed_evidence.get()[normalized] = (actual_sql, bound_values)
        return columns, values, truncated or len(values) == row_limit

    protected_helper = upstream._execute_planned_query
    if not {"validate_select", "execute_readonly_via_tool"}.issubset(protected_helper.__code__.co_names):
        raise RuntimeError("Unsupported Text2SQL execution contract")
    if not {"_execute_planned_query", "get_schema", "get_query_engine"}.issubset(upstream.query.__code__.co_names):
        raise RuntimeError("Unsupported Text2SQL query contract")
    run_query = _bind(
        upstream.query,
        {
            "_execute_planned_query": _bind(
                protected_helper,
                {"validate_select": scoped_select, "execute_readonly_via_tool": execute, "record_query": _discard},
            ),
            "get_query_engine": lambda: engine,
            "get_schema": lambda: schema,
            "get_context": lambda _session: [],
            "get_catalog": dict,
            "get_semantic_catalog": dict,
            "find_template": _discard,
            "record_turn": _discard,
            "record_query": _discard,
            "conversation_requests_business_insights": lambda *_a, **_kw: False,
        },
    )
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

    def authorize(authorization: str, request_scope: str):
        if not hmac.compare_digest(authorization.encode(), f"Bearer {credential}".encode()):
            raise _error(401, "unauthorized")
        if not hmac.compare_digest(request_scope.encode(), fingerprint.encode()):
            raise _error(403, "scope_mismatch")

    def set_response_headers(response: Response):
        response.headers[_SCOPE_HEADER] = fingerprint
        response.headers["Cache-Control"] = "private, no-store"

    @asynccontextmanager
    async def execution_budget():
        if busy.locked():
            raise _error(409, "query_busy")
        async with busy:
            token = deadline.set(monotonic() + 22)
            audit = executed_evidence.set({})
            try:
                async with asyncio.timeout(22):
                    yield executed_evidence.get()
            except TimeoutError:
                raise _error(504, "query_timeout") from None
            finally:
                executed_evidence.reset(audit)
                deadline.reset(token)

    @app.head("/api/v1/query", status_code=204)
    async def attest(
        authorization: Annotated[str, Header()] = "",
        request_scope: Annotated[str, Header(alias=_SCOPE_HEADER)] = "",
    ) -> Response:
        authorize(authorization, request_scope)
        return Response(status_code=204, headers={
            _SCOPE_HEADER: fingerprint,
            "Cache-Control": "private, no-store",
        })

    @app.post("/api/v1/query", response_model=ScopedResponse)
    async def query(
        request: ScopedRequest,
        response: Response,
        authorization: Annotated[str, Header()] = "",
        request_scope: Annotated[str, Header(alias=_SCOPE_HEADER)] = "",
    ) -> ScopedResponse:
        authorize(authorization, request_scope)
        async with execution_budget() as statements:
            try:
                bounded_request = request.model_copy(update={"max_rows": min(request.max_rows, policy.maxRows)})
                result = await run_query(bounded_request)
                payload = result.model_dump()
                for item in [payload, *payload["result_sets"]]:
                    if item["sql"] in statements:
                        item["sql"], item["parameters"] = statements[item["sql"]]
                        if item.get("evidence"):
                            item["evidence"]["sql"] = item["sql"]
                scoped_result = ScopedResponse.model_validate(payload)
            except HTTPException as exc:
                if isinstance(exc.detail, dict) and "code" in exc.detail:
                    raise
                raise _error(exc.status_code, "query_rejected") from None
        set_response_headers(response)
        return scoped_result

    @app.post("/api/v1/query/sql/preview", response_model=ManualPreview)
    async def preview_sql(
        request: ManualPreview,
        response: Response,
        authorization: Annotated[str, Header()] = "",
        request_scope: Annotated[str, Header(alias=_SCOPE_HEADER)] = "",
    ) -> ManualPreview:
        authorize(authorization, request_scope)
        row_limit = min(request.max_rows, policy.maxRows)
        normalized, _, _ = prepare_statement(request.sql, row_limit)
        set_response_headers(response)
        return ManualPreview(sql=normalized, max_rows=row_limit)

    @app.post("/api/v1/query/sql/execute", response_model=ScopedResponse)
    async def execute_sql(
        request: ManualExecute,
        response: Response,
        authorization: Annotated[str, Header()] = "",
        request_scope: Annotated[str, Header(alias=_SCOPE_HEADER)] = "",
    ) -> ScopedResponse:
        authorize(authorization, request_scope)
        if request.max_rows > policy.maxRows:
            raise _error(409, "preview_mismatch")
        row_limit = request.max_rows
        normalized, _, _ = prepare_statement(request.sql, row_limit)
        if normalized != request.sql:
            raise _error(409, "preview_mismatch")
        async with execution_budget() as statements:
            try:
                columns, rows, truncated = execute(engine, request.sql, row_limit, policy.timeoutSeconds)
            except SQLAlchemyError:
                # Manual SQL is never sent to the model or repaired automatically.
                raise _error(422, "query_rejected") from None
            actual_sql, parameters = next(iter(statements.values()))
        set_response_headers(response)
        return ScopedResponse(
            question="Manual SQL",
            session_id=request.session_id,
            status="completed",
            mode="manual_sql",
            sql=actual_sql,
            columns=columns,
            rows=rows,
            row_count=len(rows),
            truncated=truncated,
            parameters=parameters,
        )

    return app


def create_app() -> FastAPI:
    try:
        supported = version("text2sql") == "0.4.0"
    except PackageNotFoundError:
        supported = False
    if not supported:
        raise RuntimeError("The gateway requires Text2SQL 0.4.0")
    try:
        policy = Policy.model_validate_json(os.environ["TEXT2SQL_GATEWAY_POLICY"])
        credential = os.environ["TEXT2SQL_GATEWAY_TOKEN"]
        if not re.fullmatch(r"[A-Za-z0-9._~+/=-]{1,4096}", credential):
            raise ValueError("Invalid gateway credential")
    except (KeyError, ValueError):
        raise RuntimeError("Text2SQL gateway configuration is missing or invalid") from None
    try:
        engine = get_query_engine()
    except (SQLAlchemyError, ValueError):
        raise RuntimeError("Scoped MySQL connection configuration is invalid") from None
    return _make_app(policy, credential, engine, _verified_schema)
