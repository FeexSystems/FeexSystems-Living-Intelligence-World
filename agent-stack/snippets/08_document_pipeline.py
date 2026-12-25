"""Cross-stage snippet — document-understanding orchestrator.

Composes PaddleClas-as-gate -> PaddleOCR-as-extractor, per the
cross-repo insight in research/paddleocr.md + paddleclas.md:

  page image
    -> PaddleClas(language_classification)  pick OCR lang / skip non-text
    -> PaddleClas(text_image_orientation)   rotation before OCR
    -> PaddleOCR.predict()                  dt_polys + rec_texts
    -> optional second Clas pass on cropped regions (seals/logos)

Both stacks share conventions: auto-download on first use, device flags,
score+label outputs. Treat them as interchangeable "score+label(+geom)"
stages behind one orchestrator.

Deps: pip install paddlepaddle paddleocr paddleclas
"""
import json


def gate_page_language(image_path: str) -> str | None:
    """Cheap PULC classifier -> ISO-ish language hint for PaddleOCR."""
    from paddleclas import PaddleClas

    cls = PaddleClas(model_name="language_classification", use_gpu=False)
    for batch in cls.predict(image_path):
        for item in batch:
            # label_names are language tags; map to paddleocr lang if obvious
            return item["label_names"][0] if item["label_names"] else None
    return None


def ocr_page(image_path: str, lang: str | None = None) -> list[dict]:
    """PaddleOCR 3.x -> [{text, score, poly}]."""
    from paddleocr import PaddleOCR

    kwargs = dict(
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
        device="cpu",
    )
    if lang:
        kwargs["lang"] = lang
    ocr = PaddleOCR(**kwargs)
    lines = []
    for res in ocr.predict(image_path):
        data = res.json.get("res", res.json) if hasattr(res, "json") else res
        for text, score, poly in zip(
            data.get("rec_texts", []),
            data.get("rec_scores", []),
            data.get("rec_polys", []),
        ):
            lines.append({"text": text, "score": round(float(score), 4),
                          "poly": poly})
    try:
        ocr.close()
    except Exception:
        pass
    return lines


def understand_page(image_path: str) -> dict:
    lang = gate_page_language(image_path)
    lines = ocr_page(image_path, lang=lang)
    return {
        "language_hint": lang,
        "text": "\n".join(l["text"] for l in lines),
        "lines": lines,
    }


if __name__ == "__main__":
    import sys
    result = understand_page(sys.argv[1])
    print(json.dumps(result, indent=2, ensure_ascii=False))
