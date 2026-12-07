"""Точка входа для команды python web-app/server.py."""

from pathlib import Path
from runpy import run_path


if __name__ == "__main__":
    server_path = Path(__file__).resolve().parent / "source" / "server.py"
    run_path(str(server_path), run_name="__main__")
