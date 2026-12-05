import pytest

from model_check.formula import Formula, FormulaKind
from model_check.formula_parser import parse_formula
from model_check.kripke import KripkeStructure
from model_check.kripke_parser import parse_kripke
from model_check.model_checker import failing_initial_states, model_check


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("1", True),
        ("0", False),
        ("ПШ", False),
        ("~П", True),
        ("П | ПШ", False),
        ("EX П", False),
        ("EX ПШ", True),
        ("AX ПШ", False),
        ("EF П", True),
        ("AF П", False),
        ("EG ~П", True),
        ("AG ШО", False),
        ("E(ШО U П)", False),
        ("E(~ШО U П)", False),
        ("A(ШО U П)", False),
        ("E(0 U 1)", True),
    ],
)
def test_crossing_properties(crossing_model: KripkeStructure, text: str, expected: bool) -> None:
    assert model_check(crossing_model, parse_formula(text)) is expected


def test_reports_only_failing_initial_states(crossing_model: KripkeStructure) -> None:
    formula = parse_formula("EX П")

    assert failing_initial_states(crossing_model, formula) == {"s0", "s4"}
    assert not model_check(crossing_model, formula)

    crossing_model.initial_states = {"s1"}
    assert failing_initial_states(crossing_model, formula) == set()
    assert model_check(crossing_model, formula)
    assert not model_check(crossing_model, parse_formula("AX П"))


def test_temporal_operators_follow_multiple_transitions() -> None:
    model = parse_kripke(
        "S={s0,s1,s2,s3} S0={s0} R={(s0,s1),(s1,s2),(s2,s3),(s3,s3)} "
        "AP={p,q} L={s0:{p},s1:{p},s2:{p},s3:{q}}"
    )
    af = parse_formula("AF q")
    eu = parse_formula("E(p U q)")
    au = parse_formula("A(p U q)")

    assert model_check(model, af)
    assert model_check(model, eu)
    assert model_check(model, au)

    model.labels["s1"].clear()
    assert model_check(model, af)
    assert not model_check(model, eu)
    assert not model_check(model, au)


def test_eu_accepts_right_operand_at_initial_state(crossing_model: KripkeStructure) -> None:
    crossing_model.initial_states = {"s2"}

    assert model_check(crossing_model, parse_formula("E(0 U П)"))


def test_checks_deep_formula_without_recursive_traversal(crossing_model: KripkeStructure) -> None:
    assert model_check(crossing_model, parse_formula("~" * 1600 + "1"))


def test_checks_shared_operand(crossing_model: KripkeStructure) -> None:
    operand = parse_formula("ШО")
    formula = Formula(FormulaKind.OR, children=(operand, operand))

    assert failing_initial_states(crossing_model, formula) == {"s4"}


def test_rejects_atom_outside_ap(crossing_model: KripkeStructure) -> None:
    with pytest.raises(ValueError, match="Unknown atomic proposition"):
        model_check(crossing_model, parse_formula("неизвестно"))


def test_rejects_model_invalidated_after_construction(crossing_model: KripkeStructure) -> None:
    crossing_model.transitions.remove(("s2", "s3"))

    with pytest.raises(ValueError, match="without outgoing transitions"):
        model_check(crossing_model, parse_formula("1"))
