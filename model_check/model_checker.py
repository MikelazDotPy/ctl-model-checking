"""Проверка формул CTL на структурах Крипке."""

from .formula import Formula, FormulaKind
from .kripke import KripkeStructure


def model_check(model: KripkeStructure, formula: Formula) -> bool:
    """Проверяет истинность формулы во всех начальных состояниях модели."""
    return not failing_initial_states(model, formula)


def failing_initial_states(model: KripkeStructure, formula: Formula) -> set[str]:
    """Возвращает начальные состояния, в которых формула ложна.

    На вход подаётся корректное дерево CTL.
    """
    model.validate()

    sat: dict[int, set[str]] = {}
    pending = [(formula, False)]

    while pending:
        xi, operands_ready = pending.pop()
        xi_id = id(xi)

        if operands_ready:
            operand_sets = tuple(sat[id(operand)] for operand in xi.children)
            sat[xi_id] = _satisfying_states(model, xi, operand_sets)
            continue

        if xi_id in sat:
            continue

        pending.append((xi, True))
        pending.extend((operand, False) for operand in xi.children)

    return model.initial_states - sat[id(formula)]


def _satisfying_states(
    model: KripkeStructure, xi: Formula, operand_sets: tuple[set[str], ...]
) -> set[str]:
    """Вычисляет Sat[xi] по готовым множествам для операндов."""
    match xi.kind, operand_sets:
        case FormulaKind.TRUE, ():
            return model.states.copy()
        case FormulaKind.ATOM, () if xi.name:
            if xi.name not in model.atomic_propositions:
                raise ValueError(f"Unknown atomic proposition: {xi.name!r}.")
            return {s for s in model.states if xi.name in model.labels[s]}
        case FormulaKind.NOT, (sat_phi,):
            return model.states - sat_phi
        case FormulaKind.OR, (sat_phi, sat_psi):
            return sat_phi | sat_psi
        case FormulaKind.EX, (sat_phi,):
            return {s for s, t in model.transitions if t in sat_phi}
        case FormulaKind.AF, (sat_phi,):
            return _sat_af(model, sat_phi)
        case FormulaKind.EU, (sat_phi, sat_psi):
            return _sat_eu(model, sat_phi, sat_psi)
        case _:
            raise ValueError(f"Invalid formula node: {xi.kind!r}.")


def _sat_af(model: KripkeStructure, p: set[str]) -> set[str]:
    """Добавляет состояния, все исходящие переходы которых ведут в разметку."""
    y = p.copy()
    while True:
        states_leading_outside_y = {s for s, t in model.transitions if t not in y}
        z = y | (model.states - states_leading_outside_y)
        if z == y:
            return y
        y = z


def _sat_eu(model: KripkeStructure, p: set[str], q: set[str]) -> set[str]:
    """Добавляет состояния из левого операнда с переходом в разметку."""
    y = q.copy()
    while True:
        z = y | {s for s, t in model.transitions if s in p and t in y}
        if z == y:
            return y
        y = z
