"""Разбор формул CTL с приведением к базису EX, AF и EU."""

from copy import copy
from pathlib import Path

from lark import Lark, Token, Transformer, v_args

from .formula import Formula, FormulaKind


_GRAMMAR = r"""
    ?start: implication_expr

    ?implication_expr: or_expr "=>" implication_expr -> make_implication
                     | or_expr

    ?or_expr: or_expr "|" and_expr -> make_or
            | and_expr

    ?and_expr: and_expr "&" unary_expr -> make_and
             | unary_expr

    ?unary_expr: "~" unary_expr -> negation
               | "EX" unary_expr -> ex
               | "AX" unary_expr -> ax
               | "EF" unary_expr -> ef
               | "AF" unary_expr -> af
               | "EG" unary_expr -> eg
               | "AG" unary_expr -> ag
               | "E" "(" implication_expr "U" implication_expr ")" -> eu
               | "A" "(" implication_expr "U" implication_expr ")" -> au
               | "(" implication_expr ")"
               | "1" -> truth
               | "0" -> falsity
               | NAME -> atom

    NAME: /\w+/

    %import common.WS
    %ignore WS
"""


def _copy_formula(formula: Formula) -> Formula:
    """Копирует поддерево для повторного вхождения в формулу."""
    root = copy(formula)
    pending = [(formula, root)]
    while pending:
        node, clone = pending.pop()
        clone.children = tuple(copy(child) for child in node.children)
        pending.extend(zip(node.children, clone.children))
    return root


@v_args(inline=True)
class _ToFormula(Transformer):
    """Собирает узлы формулы сразу в выбранном базисе."""

    def atom(self, name: Token) -> Formula:
        return Formula(FormulaKind.ATOM, name=str(name))

    def truth(self) -> Formula:
        return Formula(FormulaKind.TRUE)

    def falsity(self) -> Formula:
        return self.negation(self.truth())

    def negation(self, formula: Formula) -> Formula:
        return Formula(FormulaKind.NOT, children=(formula,))

    def make_or(self, left: Formula, right: Formula) -> Formula:
        return Formula(FormulaKind.OR, children=(left, right))

    def make_and(self, left: Formula, right: Formula) -> Formula:
        return self.negation(self.make_or(self.negation(left), self.negation(right)))

    def make_implication(self, left: Formula, right: Formula) -> Formula:
        return self.make_or(self.negation(left), right)

    def ex(self, formula: Formula) -> Formula:
        return Formula(FormulaKind.EX, children=(formula,))

    def af(self, formula: Formula) -> Formula:
        return Formula(FormulaKind.AF, children=(formula,))

    def eu(self, left: Formula, right: Formula) -> Formula:
        return Formula(FormulaKind.EU, children=(left, right))

    def ax(self, formula: Formula) -> Formula:
        return self.negation(self.ex(self.negation(formula)))

    def ef(self, formula: Formula) -> Formula:
        return self.eu(self.truth(), formula)

    def eg(self, formula: Formula) -> Formula:
        return self.negation(self.af(self.negation(formula)))

    def ag(self, formula: Formula) -> Formula:
        return self.negation(self.ef(self.negation(formula)))

    def au(self, left: Formula, right: Formula) -> Formula:
        never_reaches_right = self.negation(self.af(right))
        fails_before_right = self.eu(
            self.negation(_copy_formula(right)),
            self.negation(self.make_or(left, _copy_formula(right))),
        )
        return self.negation(self.make_or(never_reaches_right, fails_before_right))


_PARSER = Lark(_GRAMMAR, parser="lalr", lexer="basic", transformer=_ToFormula())


def parse_formula(text: str) -> Formula:
    """Разбирает строку и возвращает дерево формулы в выбранном базисе."""
    return _PARSER.parse(text)


def load_formula(path: str | Path) -> Formula:
    """Загружает формулу из текстового файла в кодировке UTF-8."""
    return parse_formula(Path(path).read_text(encoding="utf-8"))
