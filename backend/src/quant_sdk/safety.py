"""AST allowlist + lookahead/unsafe-IO tripwire for Python strategies."""

from __future__ import annotations

import ast

ALLOWED_MODULES: frozenset[str] = frozenset(
    {
        "__future__",
        "collections",
        "dataclasses",
        "datetime",
        "decimal",
        "math",
        "numpy",
        "polars",
        "quant_sdk",
        "statistics",
        "typing",
    }
)

BANNED_MODULES: frozenset[str] = frozenset(
    {
        "builtins",
        "ctypes",
        "importlib",
        "io",
        "multiprocessing",
        "os",
        "pathlib",
        "shutil",
        "socket",
        "subprocess",
        "sys",
    }
)

BANNED_CALLS: frozenset[str] = frozenset(
    {
        "__import__",
        "compile",
        "delattr",
        "eval",
        "exec",
        "fromfile",
        "getattr",
        "globals",
        "locals",
        "open",
        "popen",
        "read_csv",
        "read_ipc",
        "read_json",
        "read_parquet",
        "scan_csv",
        "scan_ipc",
        "scan_parquet",
        "setattr",
        "system",
        "vars",
        "write_csv",
        "write_parquet",
        "zscore",
    }
)

BANNED_ATTRS: frozenset[str] = frozenset(
    {
        "__builtins__",
        "__class__",
        "__closure__",
        "__code__",
        "__dict__",
        "__globals__",
        "__mro__",
        "__subclasses__",
    }
)


class UnsafeStrategyError(ValueError):
    """Raised when strategy AST violates sandbox allowlist or lookahead tripwires."""


def _is_negative_number(node: ast.AST) -> bool:
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        return isinstance(node.operand, ast.Constant) and isinstance(
            node.operand.value, int | float
        )
    if isinstance(node, ast.Constant) and isinstance(node.value, int | float):
        return node.value < 0
    return False


class _StrategyAstVisitor(ast.NodeVisitor):
    def __init__(self) -> None:
        self.violations: list[str] = []

    def visit_Import(self, node: ast.Import) -> None:
        for alias in node.names:
            root = alias.name.split(".")[0]
            if root in BANNED_MODULES or root not in ALLOWED_MODULES:
                self.violations.append(f"Line {node.lineno}: disallowed import '{alias.name}'")
        self.generic_visit(node)

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        if node.module:
            root = node.module.split(".")[0]
            if root in BANNED_MODULES or root not in ALLOWED_MODULES:
                self.violations.append(
                    f"Line {node.lineno}: disallowed import from '{node.module}'"
                )
        self.generic_visit(node)

    def visit_Attribute(self, node: ast.Attribute) -> None:
        if node.attr in BANNED_ATTRS:
            self.violations.append(f"Line {node.lineno}: disallowed attribute '.{node.attr}'")
        self.generic_visit(node)

    def visit_Call(self, node: ast.Call) -> None:
        if isinstance(node.func, ast.Name) and node.func.id in BANNED_CALLS:
            self.violations.append(f"Line {node.lineno}: banned call '{node.func.id}()'")
        elif isinstance(node.func, ast.Attribute):
            attr = node.func.attr
            if attr in BANNED_CALLS:
                self.violations.append(f"Line {node.lineno}: banned call '.{attr}()'")
            if attr == "shift" and node.args and _is_negative_number(node.args[0]):
                self.violations.append(
                    f"Line {node.lineno}: negative .shift(...) is banned (future lookahead)"
                )
            for kw in node.keywords:
                if attr == "shift" and kw.arg == "n" and _is_negative_number(kw.value):
                    self.violations.append(
                        f"Line {node.lineno}: negative .shift(n=...) is banned (future lookahead)"
                    )
                if (
                    attr.startswith("rolling")
                    and kw.arg == "center"
                    and isinstance(kw.value, ast.Constant)
                    and kw.value.value is True
                ):
                    self.violations.append(
                        f"Line {node.lineno}: rolling(..., center=True) is banned (lookahead)"
                    )
        self.generic_visit(node)


def check_strategy_ast(source: str) -> list[str]:
    """Return a list of AST allowlist/safety violations (empty if clean)."""
    tree = ast.parse(source)
    visitor = _StrategyAstVisitor()
    visitor.visit(tree)
    return visitor.violations


def validate_strategy_ast(source: str) -> None:
    """Validate strategy source against AST allowlist; raise UnsafeStrategyError if invalid."""
    violations = check_strategy_ast(source)
    if violations:
        raise UnsafeStrategyError("; ".join(violations))
