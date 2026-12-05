"""Командная строка для проверки формул CTL."""

import argparse
import sys
from collections.abc import Callable
from pathlib import Path
from typing import TypeVar

from lark import UnexpectedInput, UnexpectedToken

from .formula_parser import parse_formula
from .kripke_parser import parse_kripke
from .model_checker import failing_initial_states

T = TypeVar("T")


def _parse_text(text: str, location: str | Path, parse: Callable[[str], T]) -> T:
    try:
        return parse(text)
    except UnexpectedInput as error:
        message = "syntax error"
        if isinstance(error, UnexpectedToken) and error.token.type == "$END":
            message = "unexpected end of input"
        raise ValueError(
            f"{location}:{error.line}:{error.column}: {message}\n"
            f"{error.get_context(text).rstrip()}"
        ) from error
    except ValueError as error:
        raise ValueError(f"{location}: {error}") from error


def _parse_file(path: Path, parse: Callable[[str], T]) -> T:
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError as error:
        raise ValueError(f"{path}: expected a UTF-8 text file.") from error
    except OSError as error:
        raise ValueError(f"{path}: cannot read file ({error.strerror or error}).") from error
    return _parse_text(text, path, parse)


def main(argv: list[str] | None = None) -> int:
    """Читает модель и формулу и печатает результат проверки."""
    parser = argparse.ArgumentParser(
        prog="python3 -m model_check",
        description="Проверяет формулу CTL на структуре Крипке.",
    )
    parser.add_argument("model", type=Path, help="файл со структурой Крипке")
    formula_input = parser.add_mutually_exclusive_group(required=True)
    formula_input.add_argument("formula_file", nargs="?", type=Path, help="файл с формулой CTL")
    formula_input.add_argument("--formula", metavar="FORMULA", help="формула CTL в командной строке")
    args = parser.parse_args(argv)

    formula_location = args.formula_file if args.formula_file is not None else "command-line formula"
    try:
        model = _parse_file(args.model, parse_kripke)
        if args.formula_file is not None:
            formula = _parse_file(args.formula_file, parse_formula)
        else:
            formula = _parse_text(args.formula, formula_location, parse_formula)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 2

    try:
        failing = failing_initial_states(model, formula)
    except ValueError as error:
        print(f"{formula_location}: {error}", file=sys.stderr)
        return 2

    if failing:
        message = "Модель не удовлетворяет формуле."
        color = "\033[31m"
    else:
        message = "Модель удовлетворяет формуле."
        color = "\033[32m"

    if sys.stdout.isatty():
        message = f"{color}{message}\033[0m"
    print(message)

    if failing:
        states = ", ".join(sorted(failing))
        print(f"Формула ложна в начальных состояниях: {{{states}}}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
