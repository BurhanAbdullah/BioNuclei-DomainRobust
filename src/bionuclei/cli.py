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
    common.add_argument("--checkpoint", type=Path, default=None, help="BioNuclei model checkpoint (.pt). Default: the released model, downloaded and hash-checked on first use")
    common.add_argument("--output", type=Path, required=True, help="Directory for result artifacts")
    common.add_argument("--device", default="cpu", choices=("cpu", "cuda"), help="Inference device")

    p_predict = sub.add_parser("predict", parents=[common], help="Segment a fluorescence image")
    p_predict.set_defaults(handler="predict")

    p_eval = sub.add_parser("evaluate", parents=[common], help="Evaluate a prediction against a ground-truth mask")
    p_eval.add_argument("--ground-truth", type=Path, required=True, help="Ground-truth instance mask")
    p_eval.set_defaults(handler="evaluate")

    p_doctor = sub.add_parser("doctor", help="Check Python, packages, CPU, memory, disk and the model checkpoint")
    p_doctor.set_defaults(handler="doctor")

    p_demo = sub.add_parser("demo", help="Segment a synthetic sample image to check the installation")
    p_demo.add_argument("--output", type=Path, default=Path("bionuclei-demo"), help="Folder for the sample and results")
    p_demo.add_argument("--checkpoint", type=Path, default=None, help="Use this checkpoint instead of downloading")
    p_demo.set_defaults(handler="demo")

    p_verify = sub.add_parser("verify", help="Check the signature of a result bundle (zip or folder)")
    p_verify.add_argument("bundle", type=Path, help="Result zip or folder that contains signature.json")
    p_verify.add_argument("--public-key", required=True, help="Public key (base64) or a file that contains it")
    p_verify.set_defaults(handler="verify")

    args = parser.parse_args()
    if args.handler == "verify":
        raise SystemExit(_verify(args.bundle, args.public_key))
    if args.handler == "doctor":
        from .firstrun import run_doctor

        raise SystemExit(run_doctor())
    if args.handler == "demo":
        from .firstrun import run_demo

        raise SystemExit(run_demo(args.output, checkpoint=args.checkpoint))
    raise SystemExit(_run_model(args))


def _run_model(args) -> int:
    """Run predict or evaluate and turn common failures into plain advice."""
    if not args.input.is_file():
        print(f"Input not found: {args.input}. Check the path.")
        return 2
    try:
        if args.checkpoint is None:
            from .firstrun import ensure_checkpoint

            args.checkpoint = ensure_checkpoint()
        elif not args.checkpoint.is_file():
            print(f"Checkpoint not found: {args.checkpoint}. Leave out --checkpoint to download the released model.")
            return 2
        if args.handler == "predict":
            result = predict(args.input, args.checkpoint, args.output, args.device)
        else:
            result = evaluate(args.input, args.ground_truth, args.checkpoint, args.output, args.device)
    except MemoryError:
        print("Out of memory. Crop the image, close other programs, or use a machine with more RAM (bionuclei doctor shows what you have).")
        return 3
    except ValueError as exc:
        print(f"Cannot process this input: {exc}\nBioNuclei reads 2-D grayscale TIFF images. Project or split multi-channel and 3-D files first.")
        return 2
    except Exception as exc:
        if type(exc).__module__.startswith("tifffile") or "TIFF" in str(exc):
            print(f"Cannot read {args.input} as a TIFF ({exc}). Export a TIFF from your microscope software and try again.")
            return 2
        raise
    for key, value in result.items():
        print(f"{key}: {value}")
    return 0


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
