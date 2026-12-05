import os
import subprocess
import sys
from io import StringIO
from pathlib import Path

import pytest

from model_check.__main__ import main


def run_cli(*arguments: str | Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-B", "-m", "model_check", *map(str, arguments)],
        cwd=Path(__file__).resolve().parents[1],
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        capture_output=True,
        encoding="utf-8",
        timeout=10,
    )


@pytest.mark.parametrize(
    ("filename", "code", "message"),
    [
        ("можно_въехать_сразу.ctl", 1, "Модель не удовлетворяет формуле."),
        ("поезд_обязательно_въедет_сразу.ctl", 1, "Модель не удовлетворяет формуле."),
        ("безопасный_проезд.ctl", 0, "Модель удовлетворяет формуле."),
        ("возможен_въезд.ctl", 0, "Модель удовлетворяет формуле."),
        ("каждый_поезд_проедет.ctl", 1, "Модель не удовлетворяет формуле."),
        ("проезд_при_открытом_шлагбауме.ctl", 1, "Модель не удовлетворяет формуле."),
    ],
)
def test_examples_work_from_file_and_inline(
    crossing_model_path: Path, filename: str, code: int, message: str
) -> None:
    formula_path = crossing_model_path.with_name(filename)
    from_file = run_cli(crossing_model_path, formula_path)
    inline = run_cli(crossing_model_path, "--formula", formula_path.read_text(encoding="utf-8"))

    assert from_file.returncode == inline.returncode == code
    assert from_file.stdout == inline.stdout
    assert from_file.stdout.splitlines()[0] == message
    assert "\033[" not in from_file.stdout
    assert not from_file.stderr and not inline.stderr


@pytest.mark.parametrize(
    ("formula", "failing_states"),
    [("EX П", "{s0, s4}"), ("AF П", "{s0, s1, s4}")],
)
def test_cli_lists_failing_initial_states(
    crossing_model_path: Path, formula: str, failing_states: str
) -> None:
    result = run_cli(crossing_model_path, "--formula", formula)

    assert result.returncode == 1
    assert result.stdout.splitlines()[-1] == (
        f"Формула ложна в начальных состояниях: {failing_states}"
    )


def formula_rows(output: str) -> list[tuple[str, str]]:
    rows = []
    for line in output.splitlines():
        formula, result = line.split("  |  ", 1)
        rows.append((formula.rstrip(), result))
    return rows


def test_cli_checks_formula_list_in_file_order(crossing_model_path: Path) -> None:
    formulas = crossing_model_path.with_name("формулы_переезда.ctl")
    result = run_cli(crossing_model_path, "--formulas", formulas)

    assert result.returncode == 1
    assert not result.stderr
    assert formula_rows(result.stdout) == [
        ("Формула", "Результат"),
        ("EX П", "Ложна в начальных состояниях: {s0, s4}"),
        ("AX П", "Ложна в начальных состояниях: {s0, s1, s4}"),
        ("AG (П => ШО)", "Истина"),
        ("EF П", "Истина"),
        ("AG (ПШ => AF П)", "Ложна в начальных состояниях: {s0, s1, s4}"),
        ("E(ШО U П)", "Ложна в начальных состояниях: {s4}"),
    ]


def test_cli_skips_blank_lines_in_formula_list(crossing_model_path: Path, tmp_path: Path) -> None:
    path = tmp_path / "список.ctl"
    path.write_text("\n1\n\n  EF\tП \n1", encoding="utf-8")

    result = run_cli(crossing_model_path, "--formulas", path)

    assert result.returncode == 0
    assert not result.stderr
    assert formula_rows(result.stdout)[1:] == [("1", "Истина"), ("EF П", "Истина"), ("1", "Истина")]


def test_cli_checks_remaining_formulas_after_errors(crossing_model_path: Path, tmp_path: Path) -> None:
    path = tmp_path / "список.ctl"
    path.write_text("0\n\n  П | )\nunknown\n1\n", encoding="utf-8")

    result = run_cli(crossing_model_path, "--formulas", path)

    assert result.returncode == 2
    assert f"{path}:3:7: syntax error" in result.stderr
    assert "  П | )\n      ^" in result.stderr
    assert f"{path}:4: Unknown atomic proposition" in result.stderr
    assert formula_rows(result.stdout)[1:] == [
        ("0", "Ложна в начальных состояниях: {s0, s1, s4}"),
        ("П | )", "Error"),
        ("unknown", "Error"),
        ("1", "Истина"),
    ]


def test_cli_rejects_empty_formula_list(crossing_model_path: Path, tmp_path: Path) -> None:
    path = tmp_path / "список.ctl"
    path.write_text(" \n\t\n", encoding="utf-8")

    result = run_cli(crossing_model_path, "--formulas", path)

    assert result.returncode == 2
    assert not result.stdout
    assert f"{path}: expected at least one formula" in result.stderr


class Terminal(StringIO):
    def isatty(self) -> bool:
        return True


@pytest.mark.parametrize(("formula", "code", "color"), [("1", 0, "\033[32m"), ("0", 1, "\033[31m")])
def test_cli_colors_terminal_output(
    crossing_model_path: Path, monkeypatch: pytest.MonkeyPatch, formula: str, code: int, color: str
) -> None:
    stdout = Terminal()
    monkeypatch.setattr(sys, "stdout", stdout)

    assert main([str(crossing_model_path), "--formula", formula]) == code
    assert stdout.getvalue().splitlines()[0].startswith(color)
    assert stdout.getvalue().splitlines()[0].endswith("\033[0m")


@pytest.mark.parametrize(
    ("formula", "message"),
    [
        ("AF (П | )", "syntax error"),
        ("AF (", "unexpected end of input"),
        ("unknown", "Unknown atomic proposition"),
    ],
)
def test_cli_reports_inline_formula_errors(crossing_model_path: Path, formula: str, message: str) -> None:
    result = run_cli(crossing_model_path, "--formula", formula)

    assert result.returncode == 2
    assert result.stderr.startswith("command-line formula:")
    assert message in result.stderr
    assert not result.stdout


def test_cli_points_to_syntax_error_in_formula_file(crossing_model_path: Path, tmp_path: Path) -> None:
    path = tmp_path / "формула.ctl"
    path.write_text("1\n| @", encoding="utf-8")

    result = run_cli(crossing_model_path, path)

    assert result.returncode == 2
    assert f"{path}:2:3: syntax error" in result.stderr
    assert "| @\n  ^" in result.stderr


def test_cli_reads_a_single_formula_spanning_lines(crossing_model_path: Path, tmp_path: Path) -> None:
    path = tmp_path / "формула.ctl"
    path.write_text("AG (\nП => ШО\n)\n", encoding="utf-8")

    result = run_cli(crossing_model_path, path)

    assert result.returncode == 0
    assert result.stdout.splitlines() == ["Модель удовлетворяет формуле."]
    assert not result.stderr


@pytest.mark.parametrize(
    ("content", "message"),
    [
        (b"\xff", "expected a UTF-8 text file"),
        (b"S={s} S0={s} R={} AP={} L={s:{}}", "without outgoing transitions"),
    ],
)
def test_cli_reports_invalid_model_file(tmp_path: Path, content: bytes, message: str) -> None:
    path = tmp_path / "model.txt"
    path.write_bytes(content)

    result = run_cli(path, "--formula", "1")

    assert result.returncode == 2
    assert str(path) in result.stderr and message in result.stderr
    assert "Traceback" not in result.stderr


def test_cli_reports_missing_file(crossing_model_path: Path, tmp_path: Path) -> None:
    path = tmp_path / "absent.ctl"

    result = run_cli(crossing_model_path, path)

    assert result.returncode == 2
    assert f"{path}: cannot read file" in result.stderr


@pytest.mark.parametrize(
    "arguments",
    [
        (),
        ("examples/безопасный_проезд.ctl", "--formula", "1"),
        ("--formulas", "examples/формулы_переезда.ctl", "--formula", "1"),
    ],
)
def test_cli_requires_exactly_one_formula_source(
    crossing_model_path: Path, arguments: tuple[str, ...]
) -> None:
    result = run_cli(crossing_model_path, *arguments)

    assert result.returncode == 2
    assert not result.stdout
