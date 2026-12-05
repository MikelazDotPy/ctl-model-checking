"""Дерево формулы CTL в базисе EX, AF и EU."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum


class FormulaKind(Enum):
    """Виды узлов дерева приведённой формулы."""

    ATOM = "atom"
    TRUE = "true"
    NOT = "not"
    OR = "or"
    EX = "EX"
    AF = "AF"
    EU = "EU"


_ARITY = {
    FormulaKind.ATOM: 0,
    FormulaKind.TRUE: 0,
    FormulaKind.NOT: 1,
    FormulaKind.OR: 2,
    FormulaKind.EX: 1,
    FormulaKind.AF: 1,
    FormulaKind.EU: 2,
}


@dataclass
class Formula:
    """Узел дерева формулы CTL с операндами в порядке их записи."""

    kind: FormulaKind
    children: tuple[Formula, ...] = ()
    name: str | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.kind, FormulaKind):
            raise ValueError(f"Unknown formula kind: {self.kind!r}.")

        self.children = tuple(self.children)
        arity = _ARITY[self.kind]
        if len(self.children) != arity:
            raise ValueError(f"{self.kind.value} requires {arity} operands.")
        if any(not isinstance(child, Formula) for child in self.children):
            raise TypeError("All operands must be formulas.")

        if self.kind is FormulaKind.ATOM:
            if not isinstance(self.name, str) or not self.name:
                raise ValueError("An atom must have a nonempty name.")
        elif self.name is not None:
            raise ValueError("Only atoms can have a name.")
