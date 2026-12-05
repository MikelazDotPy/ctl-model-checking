"""Локальный HTTP-интерфейс к существующему CTL-чекеру."""

import argparse
import json
import sys
from dataclasses import replace
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from lark import UnexpectedInput, UnexpectedToken

WEB_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(WEB_DIR.parent))

from model_check.formula_parser import parse_formula
from model_check.kripke_parser import parse_kripke
from model_check.model_checker import failing_initial_states

EXAMPLES = WEB_DIR / "examples"
MAX_REQUEST_BYTES = 512 * 1024
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.css": ("app.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/graph.js": ("graph.js", "text/javascript; charset=utf-8"),
    "/favicon.ico": ("favicon.ico", "image/vnd.microsoft.icon"),
}


def diagnostic(error, source):
    if not isinstance(error, UnexpectedInput):
        return {"message": str(error)}

    at_end = isinstance(error, UnexpectedToken) and error.token.type == "$END"
    return {
        "message": "Неожиданный конец ввода." if at_end else "Синтаксическая ошибка.",
        "line": error.line,
        "column": error.column,
        "context": error.get_context(source).rstrip(),
    }


def check_text(model_text, formulas_text):
    try:
        model = parse_kripke(model_text)
    except (UnexpectedInput, ValueError) as error:
        return {"modelError": diagnostic(error, model_text)}

    states = sorted(model.states)
    # S0 используется при итоговой проверке M ⊨ φ. Если временно взять S0 = S,
    # публичный API возвращает все состояния, в которых φ ложна.
    all_initial = replace(model, initial_states=model.states)
    checks = []

    for line, text in enumerate(formulas_text.splitlines(), start=1):
        if not text.strip():
            continue
        entry = {"line": line, "formula": text.strip()}
        try:
            failing = failing_initial_states(all_initial, parse_formula(text))
        except (UnexpectedInput, ValueError) as error:
            entry["error"] = diagnostic(error, text)
        else:
            failed_initial = sorted(model.initial_states & failing)
            entry.update(
                holds=not failed_initial,
                satisfying=[state for state in states if state not in failing],
                failingInitial=failed_initial,
            )
        checks.append(entry)

    return {
        "model": {
            "states": [
                {
                    "id": state,
                    "initial": state in model.initial_states,
                    "labels": sorted(model.labels[state]),
                }
                for state in states
            ],
            "transitions": sorted(model.transitions),
        },
        "checks": checks,
    }


def example_response():
    model = (EXAMPLES / "железнодорожный_переезд.model").read_text(encoding="utf-8")
    formulas = (EXAMPLES / "формулы_переезда.ctl").read_text(encoding="utf-8")
    return {
        "modelText": model.rstrip("\r\n"),
        "formulasText": formulas.rstrip("\r\n"),
        "selectedLine": 6,
        "result": check_text(model, formulas),
    }


class WorkbenchHandler(BaseHTTPRequestHandler):
    def write_response(self, status, content_type, data):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def json_response(self, data, status=HTTPStatus.OK):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.write_response(status, "application/json; charset=utf-8", body)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/example":
            self.json_response(example_response())
            return

        asset = ASSETS.get(path)
        if asset is None:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        file, content_type = asset
        self.write_response(HTTPStatus.OK, content_type, (WEB_DIR / file).read_bytes())

    def do_POST(self):
        if urlsplit(self.path).path != "/api/check":
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        if self.headers.get_content_type() != "application/json":
            self.json_response({"error": "Ожидается JSON."}, HTTPStatus.UNSUPPORTED_MEDIA_TYPE)
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length > MAX_REQUEST_BYTES:
            self.json_response({"error": "Ввод превышает 512 КиБ."}, HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
            return
        try:
            payload = json.loads(self.rfile.read(max(length, 0)))
            model = payload["modelText"]
            formulas = payload["formulasText"]
            if not isinstance(model, str) or not isinstance(formulas, str):
                raise TypeError
        except (ValueError, KeyError, TypeError):
            self.json_response(
                {"error": "Передайте модель и формулы как текстовые поля."},
                HTTPStatus.BAD_REQUEST,
            )
            return

        self.json_response(check_text(model, formulas))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765, help="порт на 127.0.0.1")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), WorkbenchHandler) as server:
        print(f"CTL Module Checker — http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

