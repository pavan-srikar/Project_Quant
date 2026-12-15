"""FastAPI endpoints for built-in and user-authored Python strategies with AST validation."""

from __future__ import annotations

import ast
import hashlib
import re
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from quant_engine.db.models import BacktestRunRow, PythonScriptRow
from quant_sdk.safety import check_strategy_ast

router = APIRouter(prefix="/api/scripts", tags=["scripts"])


class ScriptPayload(BaseModel):
    name: str = Field(..., min_length=2, max_length=128)
    description: str = ""
    mode: str = "vectorized"
    source_code: str = Field(..., min_length=10, max_length=65_536)


class ValidateScriptRequest(BaseModel):
    source_code: str = Field(..., min_length=1, max_length=65_536)


def _session_factory(request: Request) -> sessionmaker[Session]:
    factory: sessionmaker[Session] = request.app.state.session_factory
    return factory


def _script_to_dto(row: PythonScriptRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "name": row.name,
        "description": row.description,
        "mode": row.mode,
        "is_builtin": row.is_builtin,
        "source_hash": row.source_hash,
        "source_code": row.source_code,
    }


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9_]+", "_", name.strip().lower()).strip("_")
    return slug[:56] or "custom_strategy"


def _validate_strategy_source(source: str) -> list[str]:
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        return [f"SyntaxError line {exc.lineno}: {exc.msg}"]
    errors = check_strategy_ast(source)
    has_entrypoint = any(
        isinstance(node, ast.FunctionDef) and node.name == "generate_signals" for node in tree.body
    )
    if not has_entrypoint:
        errors.append("Custom strategy must define top-level function generate_signals(df, params)")
    return errors


@router.get("")
def list_scripts(request: Request) -> list[dict[str, Any]]:
    factory = _session_factory(request)
    with factory() as session:
        rows = (
            session.execute(select(PythonScriptRow).order_by(PythonScriptRow.name.asc()))
            .scalars()
            .all()
        )
        return [_script_to_dto(s) for s in rows]


@router.post("/validate")
def validate_script(body: ValidateScriptRequest) -> dict[str, Any]:
    errors = _validate_strategy_source(body.source_code)
    return {"valid": len(errors) == 0, "errors": errors}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_script(body: ScriptPayload, request: Request) -> dict[str, Any]:
    errors = _validate_strategy_source(body.source_code)
    if errors:
        raise HTTPException(status_code=400, detail="; ".join(errors))

    base_id = f"user_{_slugify(body.name)}"
    source_hash = hashlib.sha256(body.source_code.encode("utf-8")).hexdigest()
    factory = _session_factory(request)
    with factory() as session:
        script_id = base_id
        suffix = 1
        while session.get(PythonScriptRow, script_id) is not None:
            suffix += 1
            script_id = f"{base_id[:48]}_{suffix}"
        row = PythonScriptRow(
            id=script_id,
            name=body.name.strip(),
            description=body.description.strip(),
            mode="vectorized",
            source_code=body.source_code,
            source_hash=source_hash,
            is_builtin=False,
        )
        session.add(row)
        session.commit()
        return _script_to_dto(row)


@router.put("/{script_id}")
def update_script(script_id: str, body: ScriptPayload, request: Request) -> dict[str, Any]:
    errors = _validate_strategy_source(body.source_code)
    if errors:
        raise HTTPException(status_code=400, detail="; ".join(errors))

    source_hash = hashlib.sha256(body.source_code.encode("utf-8")).hexdigest()
    factory = _session_factory(request)
    with factory() as session:
        row = session.get(PythonScriptRow, script_id)
        if row is None:
            raise HTTPException(status_code=404, detail=f"Script '{script_id}' not found")
        if row.is_builtin:
            raise HTTPException(status_code=403, detail="Built-in vetted scripts cannot be edited")
        row.name = body.name.strip()
        row.description = body.description.strip()
        row.source_code = body.source_code
        row.source_hash = source_hash
        session.commit()
        return _script_to_dto(row)


@router.delete("/{script_id}")
def delete_script(script_id: str, request: Request) -> dict[str, Any]:
    factory = _session_factory(request)
    with factory() as session:
        row = session.get(PythonScriptRow, script_id)
        if row is None:
            raise HTTPException(status_code=404, detail=f"Script '{script_id}' not found")
        if row.is_builtin:
            raise HTTPException(status_code=403, detail="Built-in vetted scripts cannot be deleted")
        session.execute(
            update(BacktestRunRow)
            .where(BacktestRunRow.script_id == script_id)
            .values(script_id=None)
        )
        session.delete(row)
        session.commit()
        return {"deleted": True, "id": script_id}
