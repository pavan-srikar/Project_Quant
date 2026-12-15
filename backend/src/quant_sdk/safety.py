"""AST tripwire banning dangerous builtins/imports and obvious lookahead operations."""

from __future__ import annotations

import ast

BANNED_MODULES: frozenset[str] = frozenset(
    {
        "builtins",
        "ctypes",
        "importlib",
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
        "eval",
        "exec",
        "open",
        "zscore",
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
            if root in BANNED_MODULES:
                self.violations.append(f"Line {node.lineno}: banned import '{alias.name}'")
        self.generic_visit(node)

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        if node.module:
            root = node.module.split(".")[0]
            if root in BANNED_MODULES:
                self.violations.append(f"Line {node.lineno}: banned import from '{node.module}'")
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
    """Return a list of AST tripwire violations (empty if clean)."""
    tree = ast.parse(source)
    visitor = _StrategyAstVisitor()
    visitor.visit(tree)
    return visitor.violations


def validate_strategy_ast(source: str) -> None:
    """Validate strategy source against the AST tripwire, raising UnsafeStrategyError if invalid."""
    violations = check_strategy_ast(source)
    if violations:
        raise UnsafeStrategyError("; ".join(violations))
