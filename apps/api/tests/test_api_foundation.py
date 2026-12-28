from __future__ import annotations

from fastapi.testclient import TestClient

from replay4d.main import create_app

client = TestClient(create_app())

FIXTURE_PROJECT_ID = "proj_synthetic_intersection_v1"


def test_health_endpoint() -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "replay4d-api"
    assert body["schema_version"] == "1.0.0"
    assert body["contracts_available"] is True
    assert body["synthetic_fixture_available"] is True
    assert body["detector_backend_default"] == "yolox_onnx"


def test_synthetic_fixture_endpoint() -> None:
    response = client.get("/api/v1/fixtures/synthetic-intersection")
    assert response.status_code == 200
    bundle = response.json()
    assert bundle["schema_version"] == "1.0.0"
    assert bundle["project"]["project_id"] == FIXTURE_PROJECT_ID
    assert bundle["project"]["is_synthetic"] is True
    assert bundle["project"]["synthetic_notice"]
    assert len(bundle["world_objects"]) >= 5


def test_fixture_backed_read_routes() -> None:
    assert client.get("/api/v1/projects").status_code == 200
    assert client.get(f"/api/v1/projects/{FIXTURE_PROJECT_ID}").status_code == 200
    assert client.get(f"/api/v1/projects/{FIXTURE_PROJECT_ID}/cameras/cam_north_01/metadata").status_code == 200
    assert client.get(f"/api/v1/projects/{FIXTURE_PROJECT_ID}/cameras/cam_north_01/calibration").status_code == 200
    assert client.get(f"/api/v1/projects/{FIXTURE_PROJECT_ID}/scene/geometry").status_code == 200
    assert client.get(f"/api/v1/projects/{FIXTURE_PROJECT_ID}/trajectories").status_code == 200
    assert client.get(f"/api/v1/projects/{FIXTURE_PROJECT_ID}/scene").status_code == 200
    assert client.get(f"/api/v1/projects/{FIXTURE_PROJECT_ID}/gemini/analysis").status_code == 200


def test_openapi_declares_all_required_phase1a_interfaces() -> None:
    openapi = client.get("/openapi.json").json()
    paths = set(openapi["paths"].keys())
    expected_paths = {
        "/api/v1/health",
        "/api/v1/fixtures/synthetic-intersection",
        "/api/v1/projects",
        "/api/v1/projects/{project_id}",
        "/api/v1/projects/{project_id}/cameras",
        "/api/v1/projects/{project_id}/cameras/{camera_id}/metadata",
        "/api/v1/projects/{project_id}/cameras/{camera_id}/calibration",
        "/api/v1/projects/{project_id}/reconstruct",
        "/api/v1/projects/{project_id}/jobs/{job_id}",
        "/api/v1/projects/{project_id}/jobs/{job_id}/events",
        "/api/v1/projects/{project_id}/scene",
        "/api/v1/projects/{project_id}/scene/geometry",
        "/api/v1/projects/{project_id}/trajectories",
        "/api/v1/projects/{project_id}/associations/{association_id}",
        "/api/v1/projects/{project_id}/gemini/analyze",
        "/api/v1/projects/{project_id}/gemini/analysis",
        "/api/v1/projects/{project_id}/gemini/query",
    }
    missing = expected_paths - paths
    assert not missing, f"Missing stable API paths in OpenAPI: {missing}"


def test_project_create_and_stub_gemini_validation(tmp_path, monkeypatch) -> None:
    from replay4d.storage import ProjectStore, get_project_store

    temp_store = ProjectStore(tmp_path / "data")
    monkeypatch.setattr("replay4d.routes.projects.get_project_store", lambda: temp_store)
    monkeypatch.setattr(get_project_store, "cache_clear", lambda: None)

    # Invalid request rejected with 422
    bad_project = client.post("/api/v1/projects", json={"name": ""})
    assert bad_project.status_code == 422

    # Real project creation now persists and returns 201
    valid_project = client.post(
        "/api/v1/projects",
        json={"name": "Test Intersection", "environment_type": "urban_intersection"},
    )
    assert valid_project.status_code == 201
    created = valid_project.json()
    assert created["is_synthetic"] is False
    assert created["status"] == "created"
    assert client.get(f"/api/v1/projects/{created['project_id']}").status_code == 200

    # Gemini query route now executes cleanly and returns inferred or unavailable response
    valid_query = client.post(
        f"/api/v1/projects/{FIXTURE_PROJECT_ID}/gemini/query",
        json={
            "question": "Which vehicle yielded at the east crosswalk?",
            "focus_timestamp_s": 4.0,
            "selected_object_id": "obj_veh_003",
            "include_keyframes": True,
        },
    )
    assert valid_query.status_code == 200
    body = valid_query.json()
    assert body["provenance"] in {"inferred", "unavailable"}
