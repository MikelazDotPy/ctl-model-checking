"""Командная строка для проверки формул CTL."""

import argparse
import sys
from collections.abc import Callable
from pathlib import Path
from typing import TypeVar
from unicodedata import east_asian_width

from lark import UnexpectedInput, UnexpectedToken

from .formula_parser import parse_formula
from .kripke import KripkeStructure
from .kripke_parser import parse_kripke
from .model_checker import failing_initial_states

T = TypeVar("T")


def _parse_text(
    text: str,
    location: str | Path,
    parse: Callable[[str], T],
    *,
    first_line: int | None = None,
) -> T:
    try:
        return parse(text)
    except UnexpectedInput as error:
        message = "syntax error"
        if isinstance(error, UnexpectedToken) and error.token.type == "$END":
            message = "unexpected end of input"
        line = (first_line or 1) + error.line - 1
        raise ValueError(
            f"{location}:{line}:{error.column}: {message}\n"
            f"{error.get_context(text).rstrip()}"
        ) from error
    except ValueError as error:
        source = f"{location}:{first_line}" if first_line is not None else location
        raise ValueError(f"{source}: {error}") from error


def _read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError as error:
        raise ValueError(f"{path}: expected a UTF-8 text file.") from error
    except OSError as error:
        raise ValueError(f"{path}: cannot read file ({error.strerror or error}).") from error


def _check_formula(
    model: KripkeStructure, text: str, location: str | Path, *, first_line: int | None = None
) -> set[str]:
    return _parse_text(
        text,
        location,
        lambda source: failing_initial_states(model, parse_formula(source)),
        first_line=first_line,
    )


def _color_result(message: str, holds: bool) -> str:
    if sys.stdout.isatty():
        color = "\033[32m" if holds else "\033[31m"
        return f"{color}{message}\033[0m"
    return message


def _format_states(states: set[str]) -> str:
    return "{" + ", ".join(sorted(states)) + "}"


def _display_width(text: str) -> int:
    return sum(2 if east_asian_width(char) in {"W", "F"} else 1 for char in text)


def _check_formulas_file(model: KripkeStructure, path: Path) -> int:
    formulas = [
        (line_number, text, " ".join(text.split()))
        for line_number, text in enumerate(_read_text(path).splitlines(), start=1)
        if text.strip()
    ]
    if not formulas:
        raise ValueError(f"{path}: expected at least one formula.")

    header = "Формула"
    width = max(len(header), max(_display_width(label) for _, _, label in formulas))
    print(f"{header:<{width}}  |  Результат")

    exit_code = 0
    for line_number, text, label in formulas:
        try:
            failing = _check_formula(model, text, path, first_line=line_number)
        except ValueError as error:
            print(error, file=sys.stderr)
            result = "Error"
            exit_code = 2
        else:
            if failing:
                result = f"Ложна в начальных состояниях: {_format_states(failing)}"
                exit_code = max(exit_code, 1)
            else:
                result = "Истина"
            result = _color_result(result, holds=not failing)

        padding = " " * (width - _display_width(label))
        print(f"{label}{padding}  |  {result}")

    return exit_code


def main(argv: list[str] | None = None) -> int:
    """Читает модель и печатает результаты проверки формул."""
    parser = argparse.ArgumentParser(
        prog="python3 -m model_check",
        description="Проверяет формулы CTL на структуре Крипке.",
    )
    parser.add_argument("model", type=Path, help="файл со структурой Крипке")
    formula_input = parser.add_mutually_exclusive_group(required=True)
    formula_input.add_argument("formula_file", nargs="?", type=Path, help="файл с формулой CTL")
    formula_input.add_argument("--formula", metavar="FORMULA", help="формула CTL в командной строке")
    formula_input.add_argument(
        "--formulas", metavar="FILE", type=Path, help="файл с формулами CTL по одной на строку"
    )
    args = parser.parse_args(argv)

    try:
        model = _parse_text(_read_text(args.model), args.model, parse_kripke)
        if args.formulas is not None:
            return _check_formulas_file(model, args.formulas)

        if args.formula_file is not None:
            failing = _check_formula(model, _read_text(args.formula_file), args.formula_file)
        else:
            failing = _check_formula(model, args.formula, "command-line formula")
    except ValueError as error:
        print(error, file=sys.stderr)
        return 2

    if failing:
        message = "Модель не удовлетворяет формуле."
    else:
        message = "Модель удовлетворяет формуле."
    print(_color_result(message, holds=not failing))

    if failing:
        print(f"Формула ложна в начальных состояниях: {_format_states(failing)}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
