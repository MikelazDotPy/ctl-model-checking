from pathlib import Path

import pytest
from lark import UnexpectedInput

from model_check.formula import Formula, FormulaKind as Kind
from model_check.formula_parser import load_formula, parse_formula


def node(kind: Kind, *children: Formula) -> Formula:
    return Formula(kind, children=children)


def neg(formula: Formula) -> Formula:
    return node(Kind.NOT, formula)


def disj(left: Formula, right: Formula) -> Formula:
    return node(Kind.OR, left, right)


def conj(left: Formula, right: Formula) -> Formula:
    return neg(disj(neg(left), neg(right)))


P = Formula(Kind.ATOM, name="p")
Q = Formula(Kind.ATOM, name="q")
R = Formula(Kind.ATOM, name="r")
TRUE = Formula(Kind.TRUE)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("p", P),
        ("1", TRUE),
        ("0", neg(TRUE)),
        ("~p", neg(P)),
        ("p | q", disj(P, Q)),
        ("p & q", conj(P, Q)),
        ("p => q", disj(neg(P), Q)),
        ("EX p", node(Kind.EX, P)),
        ("AF p", node(Kind.AF, P)),
        ("E(p U q)", node(Kind.EU, P, Q)),
        ("AX p", neg(node(Kind.EX, neg(P)))),
        ("EF p", node(Kind.EU, TRUE, P)),
        ("EG p", neg(node(Kind.AF, neg(P)))),
        ("AG p", neg(node(Kind.EU, TRUE, neg(P)))),
        ("A(p U q)", neg(disj(neg(node(Kind.AF, Q)), node(Kind.EU, neg(Q), neg(disj(P, Q)))))),
    ],
)
def test_parses_into_the_basis(text: str, expected: Formula) -> None:
    assert parse_formula(text) == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("p | q & r", disj(P, conj(Q, R))),
        ("(p | q) & r", conj(disj(P, Q), R)),
        ("p | q | r", disj(disj(P, Q), R)),
        ("p | q => r & p", disj(neg(disj(P, Q)), conj(R, P))),
        ("p => q => r", disj(neg(P), disj(neg(Q), R))),
        ("EX ~p | q", disj(node(Kind.EX, neg(P)), Q)),
        ("EX (p | q)", node(Kind.EX, disj(P, Q))),
        ("E(p | q U r)", node(Kind.EU, disj(P, Q), R)),
        ("E(p => q U r => p)", node(Kind.EU, disj(neg(P), Q), disj(neg(R), P))),
    ],
)
def test_precedence_and_grouping(text: str, expected: Formula) -> None:
    assert parse_formula(text) == expected


@pytest.mark.parametrize("name", ["готово_к_отправке", "EX_ready", "1flag"])
def test_parses_whole_predicate_names(name: str) -> None:
    assert parse_formula(name) == Formula(Kind.ATOM, name=name)


@pytest.mark.parametrize("text", ["", "p &", "p =>", "(p | q", "E(p U)", "p U q", "E((p U q) | r)"])
def test_rejects_invalid_formula_syntax(text: str) -> None:
    with pytest.raises(UnexpectedInput):
        parse_formula(text)


def test_formula_nodes_check_arity_and_name() -> None:
    with pytest.raises(ValueError, match="requires 2 operands"):
        node(Kind.EU, P)
    with pytest.raises(ValueError, match="nonempty name"):
        Formula(Kind.ATOM)
    with pytest.raises(ValueError, match="Only atoms can have a name"):
        Formula(Kind.TRUE, name="p")


def test_loads_formula_in_utf8(tmp_path: Path) -> None:
    path = tmp_path / "формула.ctl"
    path.write_text("EF\nдоставлено\n", encoding="utf-8")

    assert load_formula(path) == node(Kind.EU, TRUE, Formula(Kind.ATOM, name="доставлено"))
