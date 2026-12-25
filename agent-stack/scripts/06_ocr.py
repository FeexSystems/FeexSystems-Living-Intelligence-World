#!/usr/bin/env python3
"""Stage 6 — OCR (PaddleOCR 3.x, PP-OCRv6 default pipeline).

3.x API is PaddleX-backed: PaddleOCR() maps kwargs to a pipeline config;
predict() returns parallel arrays (rec_texts/rec_scores/rec_polys), NOT
the 2.x [box,(text,score)] triples. See research/paddleocr.md.

Usage:
    python scripts/06_ocr.py --image scan.jpg
    python scripts/06_ocr.py --image scan.jpg --lang en --device cpu --json
    python scripts/06_ocr.py --image doc.pdf          # single PDF path OK

Deps:  pip install paddleocr   (pulls paddlex[ocr-core] + paddlepaddle)
       For CPU-first installs: pip install paddlepaddle (CPU index) first.
"""
import argparse
import json


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--image", required=True, help="image path/URL or single PDF")
    ap.add_argument("--lang", default=None, help="e.g. en, ch, japan (auto if unset)")
    ap.add_argument("--ocr-version", default=None, help="PP-OCRv3|v4|v5|v6")
    ap.add_argument("--device", default="cpu", help="cpu | gpu | gpu:0 | npu")
    ap.add_argument("--engine", default="paddle_static",
                    choices=["paddle_static", "paddle_dynamic", "onnxruntime", "transformers"])
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    from paddleocr import PaddleOCR

    kwargs = dict(
        # Docs' recommended fast path: skip the 3 optional heavy models.
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
        device=args.device,
        engine=args.engine,
    )
    if args.lang:
        kwargs["lang"] = args.lang
    if args.ocr_version:
        kwargs["ocr_version"] = args.ocr_version

    ocr = PaddleOCR(**kwargs)
    lines = []
    for res in ocr.predict(args.image):
        data = res.json.get("res", res.json) if hasattr(res, "json") else res
        texts = data.get("rec_texts", [])
        scores = data.get("rec_scores", [])
        polys = data.get("rec_polys", data.get("rec_boxes", []))
        for text, score, poly in zip(texts, scores, polys):
            lines.append({
                "text": text,
                "score": round(float(score), 4),
                "poly": [[int(x), int(y)] for x, y in poly] if poly else None,
            })
        # res.print() / res.save_to_img() / res.save_to_json() also exist
    try:
        ocr.close()
    except Exception:
        pass

    if args.json:
        print(json.dumps(lines, indent=2, ensure_ascii=False))
    else:
        for l in lines:
            print(f"[{l['score']:.2f}] {l['text']}")
        print(f"# {len(lines)} text line(s)", file=__import__("sys").stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
