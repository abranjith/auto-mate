import os
from pathlib import Path

import pandas as pd
import pytest

from main import main


@pytest.fixture
def folders(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTOMATE_OUTPUT_DIR", str(tmp_path / "out"))
    monkeypatch.setenv("HOME", str(tmp_path))
    return tmp_path


def test_main(folders, capsys):
    main()
    assert capsys.readouterr().out
    assert Path(__file__).parent.name
    assert Path(os.environ["AUTOMATE_INPUT_DIR"]).exists()


def test_missing_file(tmp_path):
    with pytest.raises(FileNotFoundError):
        pd.read_csv(tmp_path / "missing.csv")
