"""Starting values for a new configuration.

The time grid and class patterns come from the scheduler library's own department
example (``examples/sample_config.json``): MWF and TR lecture patterns plus the lab
patterns that go with them, 9 of 16 enabled. A new configuration starts with these so
courses can be added straight away; they remain fully editable.
"""

import copy
import json
from functools import cache
from importlib import resources
from pathlib import Path

DEFAULT_LIMIT = 10
"""The library's own default generation limit."""


@cache
def _default_time_slots() -> dict:
    text = (
        resources.files("zimpasta.model")
        .joinpath("data/default_time_slots.json")
        .read_text(encoding="utf-8")
    )
    return json.loads(text)


def default_time_slot_config() -> dict:
    """A fresh copy of the default ``time_slot_config`` document."""
    return copy.deepcopy(_default_time_slots())


def empty_configuration() -> dict:
    """A new configuration document: default time slots, no rooms, labs, courses, or faculty."""

    root = Path(__file__).resolve().parents[3]
    file_path = root / "frontend" / "public" / "new_config.json"
    with open(file_path, "r") as file:
        data = json.load(file)
    
    return data
