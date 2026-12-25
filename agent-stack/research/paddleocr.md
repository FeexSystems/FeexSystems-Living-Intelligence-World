# PaddleOCR — Research Dossier

Source: `https://github.com/PaddlePaddle/PaddleOCR` (shallow clone @ `main`, `.agent-mining/paddleocr`). License: **Apache-2.0** (`LICENSE`, verified — standard Apache 2.0 text).

## Role in a document/vision pipeline

PaddleOCR is the upstream OCR engine for the Paddle ecosystem: it turns page images/PDFs into ordered text lines with bounding polygons and per-line confidence scores. In a document-understanding stack it is the text-extraction front end feeding layout analysis (PP-StructureV3), table/recogition modules (`TableRecognitionPipelineV2`, `FormulaRecognitionPipeline`, `SealRecognition`), VLM pipelines (`PaddleOCRVL`, `DocVLM`), or plain `rec_texts` → downstream LLM/RAG. The repo also ships the legacy PP-OCR 2.x training/codebase under `ppocr/` and `ppstructure/` (not shipped as the `paddleocr` pip package — see below).

**Critical repo-layout fact**: the PyPI package `paddleocr` is now (3.x, current `main`) a thin wrapper over **PaddleX** (`paddlex`), not the old PP-OCR implementation. `paddleocr/paddleocr/_pipelines/ocr.py` maps constructor args onto PaddleX pipeline YAML config. The old 2.x Python API (`use_angle_cls`, `det_model_dir`, `cls_model_dir`, `rec_model_dir`, `paddleocr --image_dir`) still exists in-repo under `docs/version2.x/` and the `ppocr/` training tree, but current releases re-expose it only as *deprecated argument aliases* (`_DEPRECATED_PARAM_NAME_MAPPING`, `ocr.py:41-52`).

## Architecture

Entry points:
- `paddleocr/__init__.py:84-131` — exports `PaddleOCR`, `PPStructureV3`, `TableRecognitionPipelineV2`, `PaddleOCRVL`, `DocVLM`, module classes (`TextDetection`, `TextRecognition`, `LayoutDetection`, `DocImgOrientationClassification`, ...), plus a hosted-API client (`PaddleOCRClient`, `_api_client/`).
- `paddleocr/_cli.py` + `paddleocr/__main__.py` — console script `paddleocr = "paddleocr.__main__:console_entry"` (`pyproject.toml:63`). Subcommands per pipeline: `paddleocr ocr -i <input>`, `paddleocr structurev3`, `paddleocr table-recognition`, etc. CLI args map to the same constructor params (`_pipelines/ocr.py:425-604`).
- `paddleocr/_pipelines/base.py:54-67` — `PaddleXPipelineWrapper.__init__(paddlex_config=None, **common_args)` builds merged PaddleX YAML config then calls `paddlex.create_pipeline(config=...)` (line 102-105).

OCR pipeline internals:
- `paddleocr/_pipelines/ocr.py` — `PaddleOCR(PaddleXPipelineWrapper)` (line ~68). Constructor collects `text_detection_model_*`, `textline_orientation_*`, `text_recognition_*`, `doc_orientation_classify_*`, `doc_unwarping_*` params, translates deprecated 2.x names, then `_get_paddlex_config_overrides()` (line 247-316) emits a PaddleX config dict like `SubModules.TextDetection.model_name`, `SubModules.TextRecognition.batch_size`, `SubPipelines.DocPreprocessor.use_doc_orientation_classify`, etc.
- Model auto-resolution `_get_ocr_model_names(lang, ocr_version)` (`ocr.py:318-422`): defaults to `PP-OCRv6_medium_det` + `PP-OCRv6_medium_rec` when nothing specified (line 330-331). Supported `ocr_version`: `PP-OCRv3`, `PP-OCRv4`, `PP-OCRv5`, `PP-OCRv6` (line 46). Language dispatch: v6 supports `ch`, `chinese_cht`, `en`, `japan` + most LATIN langs (excluding `pi`); v5 covers CJK + latin/eslav/arabic/cyrillic/devanagari/korean/th/el/te/ta; v4 only `ch`/`en`; v3 fallback for older langs. **Return is `(det_model_name, rec_model_name)` strings** — PaddleX downloads official inference packages automatically.
- Pipeline stages (per PaddleX OCR pipeline, exposed in docs `docs/version3.x/paddleocr_and_paddlex.md`): optional DocPreprocessor (page-orientation classify → optional doc unwarping) → TextDetection (DB-family, outputs `dt_polys`/`dt_scores`) → optional TextLineOrientation (0/90/180/270° cls, formerly `use_angle_cls`) → TextRecognition (CRNN/CTC/SVTR-family, batched over detected lines).
- Other pipelines in `_pipelines/`: `pp_structurev3.py` (layout+table+OCR full doc parse), `doc_understanding.py`, `paddleocr_vl.py` (VLM), `table_recognition_v2.py`, `seal_recognition.py`, `formula_recognition.py`, `pp_doctranslation.py`, `pp_chatocrv4_doc.py`, `doc_preprocessor.py`, `_patch_layout_parsing.py`.
- Module-level (non-pipeline) classes in `_models/`: `TextDetection`, `TextRecognition`, `TextLineOrientationClassification`, `LayoutDetection`, `DocImgOrientationClassification`, `TextImageUnwarping`, `TableCellsDetection`, `TableClassification`, `TableStructureRecognition`, `FormulaRecognition`, `ChartParsing`, `SealTextDetection`, `DocVLM` — each is a standalone PaddleX module wrapper for custom orchestration.

Legacy 2.x inference (still in repo, not the pip API): `ppocr/ppocr/` contains modeling/postprocess/train code; 2.x inference path was `ppocr.system.predict_system.PredictSystem` (det → cls → rec). Only relevant for reading old code; do not import.

## Integration contract

Python API (3.x, current):

```python
from paddleocr import PaddleOCR

ocr = PaddleOCR(
    use_doc_orientation_classify=False,
    use_doc_unwarping=False,
    use_textline_orientation=False,
    # lang="en", ocr_version="PP-OCRv5", device="gpu",
    # engine="onnxruntime",  # or "transformers", "paddle_static", "paddle_dynamic"
    # text_detection_model_name="PP-OCRv5_mobile_det",
    # text_recognition_model_name="PP-OCRv5_mobile_rec",
)
result = ocr.predict("./img.png")          # list of Result objects
# or: for res in ocr.predict_iter(input): ...   # generator
res.print(); res.save_to_img("out"); res.save_to_json("out")
ocr.close()
```

- `predict(input)` / `predict_iter(input)` accept `np.ndarray` (RGB-ish BGR? PaddleX handles both; docs say `numpy.ndarray` image data), str path/URL/directory (dir of images; **PDF must be a single file path**, no PDF-in-dir), or list of these (`ocr.py:179-237`; docs `OCR.en.md` §predict params).
- Deprecated 2.x methods: `ocr.ocr(img)` still works via `deprecated` shim (`ocr.py:239-241`).

Result object shape (`docs/version3.x/pipeline_usage/OCR.en.md` ~line 1830-1860; example JSON line ~1244-1252). `res.json["res"]` (or `res.json` dict) contains:
- `input_path`, `page_index` (PDF page or None), `model_settings` (`use_doc_preprocessor`, `use_textline_orientation`)
- `doc_preprocessor_res` (only when enabled): `angle` ∈ {0,1,2,3} = 0/90/180/270°, -1 when off
- `dt_polys`: list of `(4,2)` int16 vertex polygons (all detections); `dt_scores`: det confidences
- `text_det_params`: `limit_side_len`, `limit_type`, `thresh`, `box_thresh`, `unclip_ratio`, `max_side_limit`
- `textline_orientation_angles`: per-line angle list ([-1,...] when disabled)
- `rec_texts`: `List[str]` filtered by `text_rec_score_thresh`; `rec_scores`: `List[float]`; `rec_polys`: filtered polygons same format as `dt_polys`; `rec_boxes`: `(n,4)` int16 `[x_min,y_min,x_max,y_max]`
- **There is no `[box, text, score]` triple in 3.x** — texts/scores/polys are parallel arrays, aligned by index. To get word-level boxes pass `return_word_box=True`.

2.x output format (for legacy reference): `result` was `List[List[[box, (text, score)], ...]]` — list per image of `[polygon_box, (text, score)]` pairs (`docs/version2.x/ppocr/quick_start.en.md` line ~59, 157).

CLI (3.x):
```bash
paddleocr ocr -i ./img.png \
  --use_doc_orientation_classify False --use_doc_unwarping False \
  --use_textline_orientation False --save_path ./output --device gpu:0
paddleocr ocr -i ./img.png --ocr_version PP-OCRv4
paddleocr ocr -i https://.../img.png --engine onnxruntime
```
(`OCR.en.md` quick-start; `-i/--input`, `--save_path` defined in `_utils/cli.py:31-45`.)

## Configuration

Constructor kwargs on `PaddleOCR(...)` (`ocr.py:69-95`):
- Model selection: `lang` (auto-picks det+rec pair), `ocr_version` ∈ {PP-OCRv3,v4,v5,v6}, or explicit `text_detection_model_name`/`_model_dir`, `text_recognition_model_name`/`_model_dir`, `textline_orientation_model_*`, `doc_orientation_classify_model_*`, `doc_unwarping_model_*` (+ `_batch_size` for cls/rec).
- Feature toggles: `use_doc_orientation_classify`, `use_doc_unwarping`, `use_textline_orientation` (bool|None; docs recommend disabling all three for speed).
- Detection tuning: `text_det_limit_side_len` (default 736-ish via PaddleX), `text_det_limit_type` (`min`/`max`), `text_det_thresh` (0.3), `text_det_box_thresh` (0.6), `text_det_unclip_ratio` (1.5), `text_det_input_shape` (C,H,W), `text_rec_score_thresh`, `text_rec_input_shape`, `return_word_box`.
- Deprecated aliases accepted via `**kwargs` (`ocr.py:41-52`): `det_model_dir`, `det_limit_side_len`, `det_limit_type`, `det_db_thresh`, `det_db_box_thresh`, `det_db_unclip_ratio`, `rec_model_dir`, `rec_batch_num`, `use_angle_cls`, `cls_model_dir`, `cls_batch_num` — mutually exclusive with new names.
- Common engine args (any pipeline, `_common_args.py:38-74`): `device` (`cpu`/`gpu`/`gpu:0`/`npu`/multi `gpu:0,1`), `engine` ∈ `paddle|paddle_static|paddle_dynamic|transformers|onnxruntime`, `use_tensorrt`/`precision` (fp32/fp16 TensorRT subgraph), `enable_mkldnn`, `mkldnn_cache_capacity`, `cpu_threads`, `enable_cinn`, `enable_hpi`, `engine_config`. Unknown kwargs raise `ValueError` — **you cannot pass `use_gpu=True`; the 3.x API uses `device="gpu"`**.
- `paddlex_config=<yaml path>` bypasses auto-config entirely; `export_paddlex_config_to_yaml(path)` dumps effective config.
- Model zoo (`docs/version3.x/model_list.md`): det — PP-OCRv6_{medium,small,tiny}_det, PP-OCRv5_{server,mobile}_det, PP-OCRv4_{server,mobile}_det, PP-OCRv3_{server,mobile}_det, seal dets; rec — PP-OCRv6_{medium,small,tiny}_rec, PP-OCRv5 server/mobile + per-language mobile recs (`{latin,eslav,arabic,cyrillic,devanagari,korean,th,el,te,ta}_PP-OCRv5_mobile_rec`), PP-OCRv4/v3 mobile+en recs. Inference packages download from `paddle-model-ecology.bj.bcebos.com` as `*_infer.tar`.
- Engines: default `paddle_static`; `engine="onnxruntime"` runs exported ONNX models (no manual ONNX export needed — PaddleX serves ONNX-format weights for the onnxruntime engine; see `inference_engine.en.md`); `engine="transformers"` uses HF transformers weights. iOS/Android/browser deploys use exported ONNX + onnxruntime (`docs/.../cross_platform/ios_deployment.en.md`).

## Code snippets (verbatim from repo docs)

Default pipeline (`docs/version3.x/pipeline_usage/OCR.en.md` ~line 1294):
```python
from paddleocr import PaddleOCR

# Uses PP-OCRv6 models by default
ocr = PaddleOCR(
    use_doc_orientation_classify=False, # Disables document orientation classification model via this parameter
    use_doc_unwarping=False, # Disables text image rectification model via this parameter
    use_textline_orientation=False, # Disables text line orientation classification model via this parameter
)
# ocr = PaddleOCR(lang="en") # Uses English model by specifying language parameter
# ocr = PaddleOCR(ocr_version="PP-OCRv5") # Switches to PP-OCRv5 version via ocr_version parameter
# ocr = PaddleOCR(device="gpu") # Enables GPU acceleration for model inference via device parameter
result = ocr.predict("./general_ocr_002.png")
for res in result:
    res.print()
    res.save_to_img("output")
    res.save_to_json("output")
```

ONNX-runtime engine (same doc, ~line 2662):
```python
from paddleocr import PaddleOCR

ocr = PaddleOCR(
    use_doc_orientation_classify=False,
    use_doc_unwarping=False,
    use_textline_orientation=False,
    engine="onnxruntime",
)
# ocr = PaddleOCR(lang="en", engine="onnxruntime")
# ocr = PaddleOCR(ocr_version="PP-OCRv5", engine="onnxruntime")
# ocr = PaddleOCR(device="gpu", engine="onnxruntime")
result = ocr.predict("./general_ocr_002.png")
```

Custom model dirs (~line 2616):
```python
pipeline = PaddleOCR(text_detection_model_dir="./your_det_model_path")
# pipeline = PaddleOCR(text_detection_model_name="PP-OCRv5_mobile_det",
#                      text_detection_model_dir="./your_v5_mobile_det_model_path")
```

CLI (`OCR.en.md` quick start):
```bash
paddleocr ocr -i https://paddle-model-ecology.bj.bcebos.com/paddlex/imgs/demo_image/general_ocr_002.png \
    --use_doc_orientation_classify False \
    --use_doc_unwarping False \
    --use_textline_orientation False \
    --save_path ./output \
    --device gpu:0
```

2.x legacy usage (deprecated, `docs/version2.x/ppocr/quick_start.en.md:157`):
```python
ocr = PaddleOCR(use_angle_cls=True, lang='en')
result = ocr.ocr(img)  # -> [[ [box,(text,score)], ... ]]
```

## Gotchas (what an LLM agent will get wrong)

1. **API generation mismatch.** `pip install paddleocr` today gives 3.x (`paddlex`-backed). Tutorials showing `use_angle_cls`, `use_gpu`, `det_limit_side_len`, `cls_model_dir`, `rec_batch_num` are 2.x. In 3.x those args are *deprecated aliases* (accepted but warned) and `use_gpu` is **not** a valid kwarg — unknown kwargs raise `ValueError`. Use `device="gpu"`.
2. **Result shape changed.** 2.x returned `[[box,(text,score)]]` triples; 3.x returns parallel arrays `rec_texts`/`rec_scores`/`rec_polys`/`rec_boxes` (aligned by index) inside `res.json["res"]` (or `res.json` — attribute names vary; `print()`/`save_to_json()` are the stable interfaces). No `"text"`/`"score"`/`"box"` dict keys exist.
3. **Default is heavy.** Current default is **PP-OCRv6 medium det+rec** plus optional doc-preprocessor and textline-orientation models — first run auto-downloads several inference packages and runs 3+ models. For fast prototyping pass the three `use_*=False` flags (docs' own examples do this).
4. **Framework dependency.** `paddleocr` depends on `paddlex[ocr-core]`, which pulls `paddlepaddle` (CPU wheel ~hundreds of MB; GPU wheel is a separate index). CPU-only install needs `pip install paddlepaddle` from the CPU index first, else paddlex may resolve a CUDA build or fail.
5. **`lang`+`ocr_version` ignored** if you also pass explicit model name/dir (warning at `ocr.py:123-127`). PP-OCRv6 only supports a subset of langs — `lang="ka"` etc. resolve to v3/v5 pairs.
6. **PDF**: single file path only; directories of PDFs unsupported. Input is auto-rasterized per page.
7. **Model downloads** hit `paddle-model-ecology.bj.bcebos.com` (Baidu BOS) on first use — needs network or pre-seeded model dirs.
8. **Engine choice**: `paddle_static` default is fastest; `onnxruntime` avoids Paddle framework quirks but needs `onnxruntime` dep; `transformers` needs HF weights. `device="gpu:0,1"` enables parallel multi-device inference on some pipelines.
9. Repo contains training code (`ppocr/`, `ppstructure/`, `tools/`) and many pipeline docs — when mining, distinguish `paddleocr/` (the shipped package) from `ppocr/` (legacy PP-OCR internals).

## Minimal runnable recipe

```bash
# CPU-friendly
pip install paddleocr            # pulls paddlex[ocr-core] + paddlepaddle
# or: pip install "paddleocr[all]"

paddleocr ocr -i ./page.png \
  --use_doc_orientation_classify False --use_doc_unwarping False \
  --use_textline_orientation False --save_path ./out --device cpu

# Python
python -c "from paddleocr import PaddleOCR; \
o=PaddleOCR(use_doc_orientation_classify=False,use_doc_unwarping=False,use_textline_orientation=False); \
r=o.predict('page.png'); [x.print() for x in r]"
```
