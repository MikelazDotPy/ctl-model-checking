"""Конечные структуры Крипке для проверки формул CTL."""

from dataclasses import dataclass


@dataclass
class KripkeStructure:
    """Конечная структура Крипке (S, S0, R, AP, L).

    Состояния и атомарные предикаты задаются строковыми именами.
    В ``labels`` передаются пометки всех состояний, включая пустые.
    После изменения полей согласованность можно проверить методом ``validate()``.
    """

    states: set[str]
    initial_states: set[str]
    transitions: set[tuple[str, str]]
    atomic_propositions: set[str]
    labels: dict[str, set[str]]

    def __post_init__(self) -> None:
        self.states = set(self.states)
        self.initial_states = set(self.initial_states)
        self.transitions = set(self.transitions)
        self.atomic_propositions = set(self.atomic_propositions)
        self.labels = {state: set(label) for state, label in self.labels.items()}
        self.validate()

    def validate(self) -> None:
        """Проверяет, что модель удовлетворяет определению структуры Крипке."""
        if not self.states:
            raise ValueError("A Kripke structure must contain at least one state.")
        if not self.initial_states:
            raise ValueError("A Kripke structure must contain at least one initial state.")

        unknown_initial_states = self.initial_states - self.states
        if unknown_initial_states:
            raise ValueError(f"Unknown initial states: {sorted(unknown_initial_states)}.")

        transition_sources = set()
        for transition in self.transitions:
            if not isinstance(transition, tuple) or len(transition) != 2:
                raise ValueError(f"Expected a transition pair, got {transition!r}.")
            s, t = transition
            if s not in self.states or t not in self.states:
                raise ValueError(f"Unknown state in transition {s!r} -> {t!r}.")
            transition_sources.add(s)

        states_without_transitions = self.states - transition_sources
        if states_without_transitions:
            raise ValueError(
                f"States without outgoing transitions: {sorted(states_without_transitions)}."
            )

        unknown_labeled_states = self.labels.keys() - self.states
        if unknown_labeled_states:
            raise ValueError(f"Labels for unknown states: {sorted(unknown_labeled_states)}.")

        missing_labels = self.states - self.labels.keys()
        if missing_labels:
            raise ValueError(f"Missing label entries for states: {sorted(missing_labels)}.")

        for state, label in self.labels.items():
            unknown_propositions = label - self.atomic_propositions
            if unknown_propositions:
                raise ValueError(
                    f"Unknown propositions in the label of {state!r}: "
                    f"{sorted(unknown_propositions)}."
                )
