"""Разбор текстового описания структуры Крипке."""

from pathlib import Path
from typing import TypedDict

from lark import Lark, Token, Transformer, v_args

from .kripke import KripkeStructure


_GRAMMAR = r"""
    start: "S" "=" name_set "S0" "=" name_set transitions "AP" "=" name_set labels

    name_set: "{" [NAME ("," NAME)*] "}"
    transitions: "R" "=" "{" [transition ("," transition)*] "}"
    transition: "(" NAME "," NAME ")"
    labels: "L" "=" "{" [label ("," label)*] "}"
    label: NAME ":" name_set

    NAME: /\w+/

    %import common.WS
    %ignore WS
"""


class _KripkeFields(TypedDict):
    states: set[str]
    initial_states: set[str]
    transitions: set[tuple[str, str]]
    atomic_propositions: set[str]
    labels: dict[str, set[str]]


@v_args(inline=True)
class _ToKripke(Transformer):
    """Собирает поля структуры Крипке из разобранных компонентов."""

    def NAME(self, token: Token) -> str:
        return str(token)

    def name_set(self, *names: str) -> set[str]:
        return set(names)

    def transition(self, s: str, t: str) -> tuple[str, str]:
        return s, t

    def transitions(self, *pairs: tuple[str, str]) -> set[tuple[str, str]]:
        return set(pairs)

    def label(self, state: str, propositions: set[str]) -> tuple[str, set[str]]:
        return state, propositions

    def labels(self, *entries: tuple[str, set[str]]) -> dict[str, set[str]]:
        labels: dict[str, set[str]] = {}
        for state, propositions in entries:
            if state in labels:
                raise ValueError(f"Duplicate label for state {state!r}.")
            labels[state] = propositions
        return labels

    def start(
        self,
        states: set[str],
        initial_states: set[str],
        transitions: set[tuple[str, str]],
        atomic_propositions: set[str],
        labels: dict[str, set[str]],
    ) -> _KripkeFields:
        return {
            "states": states,
            "initial_states": initial_states,
            "transitions": transitions,
            "atomic_propositions": atomic_propositions,
            "labels": labels,
        }


_PARSER = Lark(_GRAMMAR, parser="lalr", transformer=_ToKripke(), maybe_placeholders=False)


def parse_kripke_fields(text: str) -> _KripkeFields:
    """Разбирает поля, в том числе у ещё не завершённой модели."""
    return _PARSER.parse(text)


def parse_kripke(text: str) -> KripkeStructure:
    """Разбирает строку с описанием структуры Крипке."""
    return KripkeStructure(**parse_kripke_fields(text))


def load_kripke(path: str | Path) -> KripkeStructure:
    """Загружает структуру Крипке из текстового файла в кодировке UTF-8."""
    return parse_kripke(Path(path).read_text(encoding="utf-8"))
