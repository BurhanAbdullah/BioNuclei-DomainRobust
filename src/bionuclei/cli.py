"""Command-line interface for end-user BioNuclei testing."""
from __future__ import annotations

import argparse
from pathlib import Path

from . import __version__
from .inference import evaluate, predict


def main() -> None:
    parser = argparse.ArgumentParser(prog="bionuclei", description="Run BioNuclei fluorescence nuclear segmentation locally.")
    parser.add_argument("--version", action="version", version=f"BioNuclei {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--input", type=Path, required=True, help="2-D fluorescence TIFF image")
    common.add_argument("--checkpoint", type=Path, required=True, help="BioNuclei model checkpoint (.pt)")
    common.add_argument("--output", type=Path, required=True, help="Directory for result artifacts")
    common.add_argument("--device", default="cpu", choices=("cpu", "cuda"), help="Inference device")

    p_predict = sub.add_parser("predict", parents=[common], help="Segment a fluorescence image")
    p_predict.set_defaults(handler="predict")

    p_eval = sub.add_parser("evaluate", parents=[common], help="Evaluate a prediction against a ground-truth mask")
    p_eval.add_argument("--ground-truth", type=Path, required=True, help="Ground-truth instance mask")
    p_eval.set_defaults(handler="evaluate")

    p_verify = sub.add_parser("verify", help="Check the signature of a result bundle (zip or folder)")
    p_verify.add_argument("bundle", type=Path, help="Result zip or folder that contains signature.json")
    p_verify.add_argument("--public-key", required=True, help="Public key (base64) or a file that contains it")
    p_verify.set_defaults(handler="verify")

    args = parser.parse_args()
    if args.handler == "verify":
        raise SystemExit(_verify(args.bundle, args.public_key))
    if args.handler == "predict":
        result = predict(args.input, args.checkpoint, args.output, args.device)
    else:
        result = evaluate(args.input, args.ground_truth, args.checkpoint, args.output, args.device)
    for key, value in result.items():
        print(f"{key}: {value}")


def _verify(bundle: Path, public_key: str) -> int:
    from .signing import verify_bundle

    key_path = Path(public_key)
    key = key_path.read_text().strip() if key_path.is_file() else public_key
    report = verify_bundle(bundle, key)
    if report.valid:
        print(f"VALID: {len(report.files)} files signed by key {report.key_id} at {report.signed_at}.")
        print("This proves the files are unchanged since the server signed them. It does not prove the measurements are correct.")
        return 0
    print("NOT VALID:")
    for problem in report.problems:
        print(f"  - {problem}")
    return 1


if __name__ == "__main__":
    main()
