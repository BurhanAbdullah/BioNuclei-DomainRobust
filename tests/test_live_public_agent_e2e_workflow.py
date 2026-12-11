from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[1]


def test_public_upload_job_is_restricted_to_upstream_main() -> None:
    path = ROOT / ".github" / "workflows" / "live-public-agent-e2e.yml"
    workflow = yaml.load(path.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)

    assert workflow["jobs"]["public-upload-to-agent"]["if"] == (
        "${{ github.event_name != 'pull_request' "
        "&& github.repository == 'BurhanAbdullah/BioNuclei-DomainRobust' "
        "&& github.ref == 'refs/heads/main' }}"
    )
    assert workflow["jobs"]["validate-pr"]["if"] == "github.event_name == 'pull_request'"
    assert workflow["on"]["push"]["branches"] == ["main"]
    assert "schedule" in workflow["on"]
    assert "workflow_dispatch" in workflow["on"]


def test_pr_validation_uses_pinned_actions_and_never_calls_public_api() -> None:
    path = ROOT / ".github" / "workflows" / "live-public-agent-e2e.yml"
    workflow = yaml.load(path.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
    steps = workflow["jobs"]["validate-pr"]["steps"]
    uses = [step.get("uses", "") for step in steps]
    assert "actions/checkout@11d5960a326750d5838078e36cf38b85af677262" in uses
    assert "actions/setup-python@a26af69be951a213d495a4c3e4e4022e16d87065" in uses
    assert all("playwright install" not in step.get("run", "") for step in steps)
    assert all("BIONUCLEI_PUBLIC_API_URL" not in step.get("env", {}) for step in steps)
