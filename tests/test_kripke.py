from pathlib import Path

import pytest
from lark import UnexpectedInput

from model_check.kripke import KripkeStructure
from model_check.kripke_parser import load_kripke, parse_kripke


@pytest.fixture
def model_args() -> dict:
    return {
        "states": {"s0", "s1"},
        "initial_states": {"s0"},
        "transitions": {("s0", "s1"), ("s1", "s1")},
        "atomic_propositions": {"p"},
        "labels": {"s0": set(), "s1": {"p"}},
    }


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"states": set()}, "at least one state"),
        ({"initial_states": set()}, "at least one initial state"),
        ({"initial_states": {"absent"}}, "Unknown initial states"),
        ({"transitions": {("absent", "s0")}}, "Unknown state in transition"),
        ({"transitions": {("s0", "absent")}}, "Unknown state in transition"),
        ({"transitions": {("s0", "s1")}}, "without outgoing transitions"),
        ({"transitions": {("s0",)}}, "Expected a transition pair"),
        ({"labels": {"s0": set()}}, "Missing label entries"),
        ({"labels": {"s0": set(), "s1": set(), "absent": set()}}, "Labels for unknown states"),
        ({"labels": {"s0": set(), "s1": {"q"}}}, "Unknown propositions"),
    ],
)
def test_rejects_invalid_structure(model_args: dict, changes: dict, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        KripkeStructure(**(model_args | changes))


def test_model_copies_input_collections(model_args: dict) -> None:
    model = KripkeStructure(**model_args)

    model_args["states"].clear()
    model_args["transitions"].clear()
    model_args["labels"]["s1"].clear()

    assert model.states == {"s0", "s1"}
    assert model.transitions == {("s0", "s1"), ("s1", "s1")}
    assert model.labels["s1"] == {"p"}


def test_validate_checks_an_edited_model(model_args: dict) -> None:
    model = KripkeStructure(**model_args)
    model.transitions.remove(("s1", "s1"))

    with pytest.raises(ValueError, match="without outgoing transitions"):
        model.validate()


def test_loads_crossing_model(crossing_model_path: Path) -> None:
    model = load_kripke(crossing_model_path)

    assert model.initial_states == {"s0", "s1", "s4"}
    assert model.transitions == {
        ("s0", "s1"), ("s0", "s4"),
        ("s1", "s1"), ("s1", "s2"),
        ("s2", "s3"), ("s3", "s3"),
        ("s4", "s1"), ("s4", "s4"),
    }
    assert model.atomic_propositions == {"ПШ", "ШО", "П"}
    assert model.labels == {
        "s0": {"ШО"},
        "s1": {"ПШ", "ШО"},
        "s2": {"ШО", "П"},
        "s3": {"ШО"},
        "s4": {"ПШ"},
    }


def test_parses_multiple_initial_states_and_empty_labels() -> None:
    model = parse_kripke("S={s0,s1} S0={s0,s1} R={(s0,s1),(s1,s1)} AP={} L={s0:{},s1:{}}")

    assert model.initial_states == {"s0", "s1"}
    assert model.atomic_propositions == set()
    assert model.labels == {"s0": set(), "s1": set()}


def test_parser_rejects_duplicate_label_entries() -> None:
    with pytest.raises(ValueError, match="Duplicate label"):
        parse_kripke("S={s} S0={s} R={(s,s)} AP={} L={s:{},s:{}}")


def test_parser_rejects_transition_without_comma() -> None:
    with pytest.raises(UnexpectedInput):
        parse_kripke("S={s} S0={s} R={(s s)} AP={} L={s:{}}")
