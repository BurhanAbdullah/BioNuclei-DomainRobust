"""The Studio 2.0 assistant: plans BioMCP steps and reports what they returned.

Rules it keeps (see docs/LOCAL_RUNTIME.md, "Assistant"):

- It only proposes steps. Nothing runs until the researcher approves, and compute
  steps still need "approved": true at /v1/jobs, checked by the bridge.
- A plan can only use tools in the bridge registry (tools.TOOLS). The arguments are
  the ids the browser already holds. The planner never invents paths or parameters.
- A summary states only numbers read from a finished job's own files. Each line is
  marked as an observation, a flag or a note, and every number names its source.
- A language model is optional and local (Ollama on this computer). Its answer is
  untrusted text: it may only pick tool names from the registry, in order. Anything
  else is discarded and the rule-based plan is used instead.
"""
from __future__ import annotations

import csv
import io
import json
import re
import statistics
import urllib.request
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from .tools import HEX64, JOB, TOOLS

ASSISTANT_VERSION = "1"
OLLAMA_URL = "http://127.0.0.1:11434"


class PlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request: str = Field(min_length=1, max_length=2000)
    image_id: str | None = Field(default=None, pattern=HEX64)
    ground_truth_image_id: str | None = Field(default=None, pattern=HEX64)
    job_id: str | None = Field(default=None, pattern=JOB)


class ExplainRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: str = Field(pattern=JOB)


# Intents, in priority order. Each maps words in the request to a tool sequence.
_INTENTS: list[tuple[str, re.Pattern, list[str], str]] = [
    ("evaluate", re.compile(r"\b(evaluat|score|ground.?truth|accuracy|dice|iou|benchmark|compare (with|to|against) (the )?(truth|annotation))", re.I),
     ["inspect_image", "evaluate_image"], "Scores the trained model against your ground-truth label image."),
    ("provenance", re.compile(r"\b(provenance|how was .* made|which model|reproduc|audit)", re.I),
     ["read_provenance"], "Reads what produced an earlier result: model, device, decoder and calibration."),
    ("results", re.compile(r"\b(result|summar|explain|what did|show (me )?the (count|numbers))", re.I),
     ["load_result_summary"], "Reads the results of an earlier segmentation."),
    ("inspect", re.compile(r"\b(inspect|metadata|pixel size|calibrat|dimension|what is (this|the) image|bit depth|metadata)\b", re.I),
     ["inspect_image"], "Reads the image's size, pixel type and intensity range."),
    ("segment", re.compile(r"\b(segment|count|nucle|outline|mask|measure|morpholog|size|shape|area|cells?)\b", re.I),
     ["inspect_image", "predict_image"], "Checks the image, then segments nuclei with the trained model and measures each one."),
]

_HELP = ("I can inspect an image, segment and measure nuclei with the trained BioNuclei model, "
         "score it against a ground-truth label image, and read the results or provenance of an earlier run. "
         "Try: \"count the nuclei and measure them\".")


@dataclass
class Step:
    tool: str
    arguments: dict
    reason: str

    def public(self) -> dict:
        spec = TOOLS[self.tool]
        return {"tool": self.tool, "title": spec.title, "permission": spec.permission,
                "needs_approval": spec.permission == "compute", "arguments": self.arguments, "reason": self.reason}


def _arguments(tool: str, req: PlanRequest) -> tuple[dict | None, str | None]:
    """Fill a tool's arguments only from ids the browser sent. Returns (args, missing)."""
    fields = TOOLS[tool].args.model_fields
    args: dict[str, str] = {}
    source = {"image_id": req.image_id, "ground_truth_image_id": req.ground_truth_image_id,
              "prediction_image_id": None, "job_id": req.job_id}
    for name in fields:
        value = source.get(name)
        if value is None:
            return None, name
        args[name] = value
    TOOLS[tool].args.model_validate(args)  # same check /v1/jobs makes
    return args, None


_MISSING = {
    "image_id": "Open an image and send it to the runtime first.",
    "ground_truth_image_id": "Scoring needs a ground-truth label image of the same size. Add it in the runtime panel.",
    "job_id": "There is no finished segmentation yet. Run one first.",
}


def _steps_for(tools: list[str], req: PlanRequest, reason: str) -> tuple[list[Step], list[str]]:
    steps, notes = [], []
    for tool in tools:
        args, missing = _arguments(tool, req)
        if args is None:
            notes.append(_MISSING.get(missing or "", f"Missing {missing}."))
            continue
        steps.append(Step(tool, args, reason))
    return steps, notes


def rule_plan(req: PlanRequest) -> dict:
    for name, pattern, tools, reason in _INTENTS:
        if pattern.search(req.request):
            steps, notes = _steps_for(tools, req, reason)
            return {"intent": name, "steps": steps, "notes": notes}
    return {"intent": "help", "steps": [], "notes": [_HELP]}


class LocalModel:
    """Optional local language model through Ollama's HTTP API on this computer only."""

    def __init__(self, model: str, url: str = OLLAMA_URL, timeout: float = 60):
        if not re.fullmatch(r"[A-Za-z0-9._:/-]{1,80}", model):
            raise ValueError("Model names use letters, digits and . _ : / - only.")
        if not url.startswith(("http://127.0.0.1:", "http://localhost:")):
            raise ValueError("The assistant model must run on this computer.")
        self.model, self.url, self.timeout = model, url.rstrip("/"), timeout

    def label(self) -> str:
        return f"ollama:{self.model}"

    def choose_tools(self, text: str) -> list[str]:
        catalogue = "\n".join(f"- {t.name}: {t.title} ({t.permission})" for t in TOOLS.values())
        prompt = ("You plan steps for a microscopy analysis program. Reply with JSON only, as "
                  '{"tools": ["tool_name", ...]}, using only these tools, at most 3, in order:\n'
                  f"{catalogue}\nRequest: {text}")
        body = json.dumps({"model": self.model, "prompt": prompt, "stream": False, "format": "json",
                           "options": {"temperature": 0}}).encode()
        req = urllib.request.Request(self.url + "/api/generate", data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:  # noqa: S310 (loopback only, checked above)
            reply = json.loads(resp.read(1_000_000)).get("response", "")
        return parse_model_tools(reply)


def parse_model_tools(reply: str) -> list[str]:
    """Accept only known tool names from untrusted model text. Raises on anything else."""
    data = json.loads(reply)
    tools = data.get("tools") if isinstance(data, dict) else None
    if not isinstance(tools, list) or not 1 <= len(tools) <= 3:
        raise ValueError("The model's plan was not a list of 1 to 3 tools.")
    for t in tools:
        if not isinstance(t, str) or t not in TOOLS:
            raise ValueError(f"The model named a tool that does not exist: {str(t)[:40]!r}.")
    return tools


def make_plan(req: PlanRequest, model: LocalModel | None) -> dict:
    base = rule_plan(req)
    planner, notes = "rules", list(base["notes"])
    steps: list[Step] = base["steps"]
    if model is not None:
        try:
            tools = model.choose_tools(req.request)
            steps, extra = _steps_for(tools, req, "Chosen by the local model from the tool list.")
            notes = extra
            planner = model.label()
        except Exception as exc:  # untrusted or unreachable: fall back, and say so
            notes.append(f"The local model's plan was not used ({type(exc).__name__}). This plan uses the built-in rules.")
    return {"assistant_version": ASSISTANT_VERSION, "planner": planner, "intent": base["intent"],
            "steps": [s.public() for s in steps], "notes": notes,
            "rules": ["Nothing runs until you approve it.", "Compute steps run on this computer.",
                      "The summary uses only numbers from the run's own files."]}


# ---------------- summaries from real outputs ----------------

def _fmt(x: float) -> str:
    return f"{x:,.0f}" if abs(x) >= 100 else f"{x:.3g}"


def summarise(tool: str, result: Any, files: dict[str, bytes], provenance: dict) -> dict:
    """Observations, flags and notes, each traced to a file or a result field. No numbers are made up."""
    obs: list[dict] = []
    flags: list[dict] = []
    notes: list[str] = []

    def o(text: str, source: str) -> None:
        obs.append({"text": text, "source": source})

    def f(text: str, action: str, source: str) -> None:
        flags.append({"text": text, "action": action, "source": source})

    res = result if isinstance(result, dict) else {}
    if tool == "inspect_image":
        if "shape" in res:
            o(f"Image is {' × '.join(map(str, res['shape']))} px, {res.get('dtype', '?')}.", "inspect_image result")
        if {"min", "max"} <= res.keys():
            o(f"Intensity range {_fmt(res['min'])} to {_fmt(res['max'])}, mean {_fmt(res.get('mean', 0))}.", "inspect_image result")
            if res["max"] == res["min"]:
                f("The image is constant, so nothing can be segmented.", "Check that the right channel was sent.", "inspect_image result")
    if tool in ("predict_image", "evaluate_image", "load_result_summary"):
        if "n_instances" in res:
            o(f"{res['n_instances']} nuclei found by the trained model.", "results.json n_instances")
            if res["n_instances"] == 0:
                f("No nuclei were found.", "Check the channel is a nuclear stain (DAPI or Hoechst) and the image is not empty.", "results.json")
        cal = res.get("spatial_calibration") or {}
        if cal and cal.get("available") is False:
            f("No pixel size in the file, so sizes are in pixels only.", "Set the pixel size in your acquisition software or Fiji and save again for µm.", "results.json spatial_calibration")
        elif cal:
            px = cal.get("pixel_size_x_um_per_px")
            if px:
                o(f"Pixel size {float(px):.4g} µm, read from the file ({cal.get('source', 'metadata')}).", "results.json spatial_calibration")
        for key, label in (("dice", "Dice"), ("iou", "IoU"), ("boundary_f1", "Boundary F1")):
            if key in res:
                o(f"{label} against your ground truth: {res[key]:.3f}.", f"results.json {key}")
        rows = _csv(files.get("measurements.csv"))
        if rows:
            shape = res.get("image_shape_px") or res.get("image_shape")
            areas = [float(r["area_pixels"]) for r in rows if r.get("area_pixels")]
            if areas:
                o(f"Median area {_fmt(statistics.median(areas))} px² (range {_fmt(min(areas))} to {_fmt(max(areas))}).", "measurements.csv area_pixels")
                if len(areas) >= 5:
                    med = statistics.median(areas)
                    small = sum(a < 0.25 * med for a in areas)
                    big = sum(a > 2.5 * med for a in areas)
                    if small:
                        f(f"{small} objects are under a quarter of the median area. They may be debris or over-split nuclei.", "Look at them in the viewer and delete or merge if needed.", "measurements.csv area_pixels")
                    if big:
                        f(f"{big} objects are over 2.5 times the median area. They may be touching nuclei merged into one.", "Check them and split if needed.", "measurements.csv area_pixels")
            ums = [float(r["area_um2"]) for r in rows if r.get("area_um2")]
            if ums:
                o(f"Median area {_fmt(statistics.median(ums))} µm².", "measurements.csv area_um2")
            circ = [float(r["circularity"]) for r in rows if r.get("circularity")]
            if circ:
                o(f"Median circularity {statistics.median(circ):.2f} (1 is a perfect circle).", "measurements.csv circularity")
            if shape and len(shape) >= 2:
                h, w = int(shape[-2]), int(shape[-1])
                edge = sum(1 for r in rows if r.get("bbox_min_row_px") not in (None, "") and (
                    int(float(r["bbox_min_row_px"])) <= 0 or int(float(r["bbox_min_col_px"])) <= 0
                    or int(float(r["bbox_max_row_px"])) >= h or int(float(r["bbox_max_col_px"])) >= w))
                if edge:
                    f(f"{edge} nuclei touch the image edge and are cut off, so their size and shape are incomplete.", "Exclude them from size statistics.", "measurements.csv bbox_*_px")
    if provenance:
        sha = provenance.get("model_sha256")
        if sha:
            o(f"Model SHA-256 {sha[:12]}…, run on {provenance.get('device') or 'cpu'}.", "job provenance")
    notes.append("These are the program's own outputs. Status: Experimental. Interpreting them biologically needs your controls and replicates.")
    return {"assistant_version": ASSISTANT_VERSION, "tool": tool, "observations": obs, "flags": flags, "notes": notes}


def _csv(data: bytes | None) -> list[dict]:
    if not data:
        return []
    return list(csv.DictReader(io.StringIO(data.decode("utf-8", "replace"))))
