#!/usr/bin/env python3
"""Stage 5 — Object detection (ultralytics YOLO).

Runs a detector over an image/video and prints boxes as JSON.

AGPL-3.0 NOTICE: keep this stage OFF any hosted/SaaS request path.
For production serving, export ONNX and run via onnxruntime instead —
see research/ultralytics.md and snippets/05_onnx_infer.py.

Usage:
    python scripts/05_detect.py --source photo.jpg --model yolo26n.pt --conf 0.25
    python scripts/05_detect.py --source video.mp4 --model yolo26n.pt --stream --json

Deps:  pip install ultralytics opencv-python
Source: agent-stack/research/ultralytics.md
"""
import argparse
import json


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True, help="image, video, dir, or stream URI")
    ap.add_argument("--model", default="yolo26n.pt", help="weights stem/file (auto-downloads)")
    ap.add_argument("--conf", type=float, default=0.25)
    ap.add_argument("--iou", type=float, default=0.5)
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--device", default="cpu", help="cpu | 0 | cuda:0 | mps")
    ap.add_argument("--stream", action="store_true", help="generator mode for video")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    from ultralytics import YOLO

    model = YOLO(args.model)
    results = model.predict(
        source=args.source,
        conf=args.conf,
        iou=args.iou,
        imgsz=args.imgsz,
        device=args.device,
        stream=args.stream,
    )

    out = []
    for r in results:
        for box in r.boxes:
            out.append({
                "xyxy": [round(v, 2) for v in box.xyxy[0].tolist()],
                "conf": round(float(box.conf), 4),
                "cls": int(box.cls),
                "name": r.names[int(box.cls)],
            })
        if args.json:
            continue
        print(f"{r.path}: {len(r.boxes)} detection(s), "
              f"speed={r.speed}")

    if args.json:
        print(json.dumps(out, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
