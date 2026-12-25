#!/usr/bin/env python3
"""Stage 7 — Image classification (PaddleClas 2.6).

predict() is a GENERATOR yielding per-batch lists of dicts with
class_ids / scores / label_names / filename. model_name is EXACT-match
against the registry (e.g. PPLCNet_x1_0, ResNet50, person_exists,
language_classification). np.ndarray input must be RGB. See
research/paddleclas.md.

Usage:
    python scripts/07_classify.py --image photo.jpg
    python scripts/07_classify.py --image photo.jpg --model PPLCNet_x1_0 --top-k 3
    python scripts/07_classify.py --image dir/ --model language_classification

Deps:  pip install paddlepaddle paddleclas   # paddle NOT pulled by paddleclas
"""
import argparse
import json


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--image", required=True, help="image path, dir, URL, or RGB ndarray")
    ap.add_argument("--model", default="PPLCNet_x1_0",
                    help="exact registry name (PPLCNet_x*, ResNet50, person_exists, ...)")
    ap.add_argument("--model-dir", default=None, help="local inference_model dir instead")
    ap.add_argument("--top-k", type=int, default=None, help="override config topk")
    ap.add_argument("--device", default="cpu", help="cpu | gpu (maps to use_gpu)")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    from paddleclas import PaddleClas

    kwargs = {"use_gpu": args.device.startswith("gpu")}
    if args.top_k is not None:
        kwargs["topk"] = args.top_k
    if args.model_dir:
        clas = PaddleClas(inference_model_dir=args.model_dir, **kwargs)
    else:
        clas = PaddleClas(model_name=args.model, **kwargs)

    rows = []
    for batch in clas.predict(args.image):
        for item in batch:
            k = args.top_k or len(item.get("label_names", []))
            rows.append({
                "filename": item.get("filename"),
                "labels": item.get("label_names", [])[:k],
                "scores": [round(float(s), 4) for s in item.get("scores", [])[:k]],
            })

    if args.json:
        print(json.dumps(rows, indent=2, ensure_ascii=False))
    else:
        for r in rows:
            for label, score in zip(r["labels"], r["scores"]):
                print(f"{score:.4f}  {label}   ({r['filename']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
