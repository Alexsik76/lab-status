import os

import pytest

from app import config

PREFIXES = tuple(
    group.model_config["env_prefix"]
    for group in vars(config).values()
    if isinstance(group, type) and issubclass(group, config._Group) and group is not config._Group
) + ("WAN_", "INVENTORY_", "CONTAINERS_", "SERVICE_")


@pytest.fixture(autouse=True)
def no_settings_from_the_machine(monkeypatch: pytest.MonkeyPatch) -> None:
    """Settings in tests come from the test, never from the environment the tests run in."""
    for name in list(os.environ):
        # pydantic-settings matches names case-insensitively, so must this.
        if name.upper().startswith(PREFIXES):
            monkeypatch.delenv(name)
