from pathlib import Path

import pytest

from model_check.kripke import KripkeStructure
from model_check.kripke_parser import load_kripke


@pytest.fixture
def crossing_model_path() -> Path:
    return Path(__file__).resolve().parents[1] / "examples" / "железнодорожный_переезд.model"


@pytest.fixture
def crossing_model(crossing_model_path: Path) -> KripkeStructure:
    return load_kripke(crossing_model_path)
