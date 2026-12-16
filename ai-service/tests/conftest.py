import pytest
from fastapi.testclient import TestClient

from app.main import app

KEY = "test-key-123"


@pytest.fixture(autouse=True)
def _key(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_API_KEY", KEY)


@pytest.fixture
def client():
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def auth():
    return {"X-API-Key": KEY}
