# Ultralytics YOLO — Inference Deployment Dossier

**Repo:** https://github.com/ultralytics/ultralytics · **Commit mined:** shallow clone of `main` @ `ultralytics/__init__.py` `__version__ = "8.4.255"` · **License:** AGPL-3.0 (`LICENSE`, header on every source file)

## License

AGPL-3.0 — strong copyleft. Implications for an agent:

- **Private/internal use**: fine — you can run and even modify locally without publishing anything.
- **SaaS/network use triggers source disclosure**: if predictions are exposed to users over a network (e.g., a hosted vision API), AGPL §13 requires offering the complete corresponding source of the whole combined work to those users. FeexSystems is a hosted SaaS → **do not link/embed Ultralytics in the production web path** unless the deployment is disclosed/acceptable. Safer paths: (a) keep it as an offline/research tool, (b) use exported ONNX/TensorRT artifacts with a non-AGPL runtime (ONNX Runtime, TensorRT, OpenVINO are all permissive — the license attaches to the Ultralytics *code*; re-running inference through `onnxruntime.InferenceSession` on an exported model does not require importing `ultralytics` at all — see `examples/python/ONNXRuntime/main.py` which only needs `onnxruntime` + `yolo_common.py`, though that example file itself is also AGPL-licensed; reimplementing the ~100-line letterbox/NMS decode is trivial), (c) request a commercial/Enterprise license from Ultralytics.
- **Exported weights**: `.pt` checkpoints are trained artifacts, not covered by AGPL in the same way as code — but distribution of converted models is a gray area; treat exported-model redistribution carefully.

## Role in a vision/inference pipeline

Ultralytics is the de-facto single-package YOLO inference framework: one `YOLO()` constructor + `.predict()`/`.track()`/`.export()` covers detect, segment, semantic-segment, depth, classify, pose, OBB, plus SAM/FastSAM/YOLO-World/YOLOE (open-vocab) and **YOLO-OCR** (`ultralytics/models/yolo/ocr.py`) — i.e. it can cover *both* generic object detection *and* a document/OCR stage in one library. It is also a converter: `model.export()` produces deployable artifacts (ONNX, TensorRT `.engine`, CoreML, OpenVINO, TFLite/LiteRT, NCNN, MNN, RKNN, TensorFlow, PaddlePaddle, Edge TPU, and more) that can then be served by non-AGPL runtimes.

## Architecture

### Model entry points

- `ultralytics/models/yolo/model.py:31` — `class YOLO(Model)`: auto-detects task from weights and dispatches to specialized classes `YOLOWorld` (:174), `YOLOE` (:222–260), RT-DETR. Constructor `YOLO("yolo26n.pt")` at `:59`.
- `ultralytics/engine/model.py` — `class Model`:
  - `_new(cfg)` `:205` — build a model from a YAML cfg (e.g. `yolo26n.yaml`).
  - `_load(weights)` `:236` — load `.pt` checkpoint via `load_checkpoint` (`:261`) or treat non-`.pt` files as exported formats via `AutoBackend` (`:265-269`).
  - `predict()` `:508`, `track()` `:585`, `val()` `:628`, `benchmark()` `:709`, `export()` `:768`, `train()` `:824`, `tune()` `:932`.
- Task-specific predictor/validator/trainer classes live under `ultralytics/models/yolo/{detect,segment,classify,pose,obb,depth,semantic}/` (`predict.py`, `val.py`, `train.py`), wired through `Model.task_map` (`model.py:1230`) and `TASKS`/`TASK2MODEL` in `ultralytics/cfg/__init__.py`.
- Other model families in `ultralytics/models/`: `rtdetr/`, `sam/`, `fastsam/`, `nas/` (YOLO-NAS), `llm.py` (YOLO-World text), `yolo/yoloe/` (open-vocab).

### Inference data flow

1. `model.predict(source, stream, **kwargs)` (`engine/model.py:508`) merges `{**self.overrides, **custom, **kwargs}` into args (`:557-560`), lazily builds/reuses a task-specific `Predictor` (`:563-571`), then calls `predictor(source, stream, cfg)` (`:583`).
2. `ultralytics/engine/predictor.py` `BasePredictor`:
   - `preprocess` `:217` — letterbox → normalize → CHW float tensor on `self.device`; fp16 batch on CUDA (`:206-211`).
   - `stream_inference` `:398` — iterates frames/sources, batches, calls model, postprocesses.
   - `postprocess` `:297` — NMS + box/mask/keypoint decode into `Results`.
   - Defaults: `default_conf = 0.25` (`:155`), `default_iou = PREDICT_IOU = 0.5` (`utils/__init__.py:962`).
3. Non-`.pt` inputs are routed to `ultralytics/nn/autobackend.py` `AutoBackend` (`:101`) — a format dispatcher: `_BACKEND_MAP` `:164` maps `onnx→ONNXBackend`, `openvino→OpenVINOBackend`, `engine→TensorRTBackend`, `coreml→CoreMLBackend`, `torchscript`, `tflite/litert`, `rknn`, `mnn`, `ncnn`, `paddle`, `triton`, etc. `__init__` `:198` picks the runtime by file suffix (`_model_type` `:420`), `forward` `:316` runs inference, `warmup` `:388`.
4. `stream=True` returns a generator of `Results` and avoids accumulating frames in RAM (module docstring `predictor.py:81-85`); sources include images, videos, dirs, globs, webcam index, and RTSP/RTMP/HTTP streams (`:15`).

### Result schema (`ultralytics/engine/results.py`)

`Results` (`:202`): `.orig_img`, `.orig_shape`, `.path`, `.names`, `.speed` (preprocess/inference/postprocess ms), and task fields — `.boxes` (`Boxes`, `:1004`), `.masks`, `.probs`, `.keypoints`, `.obb`, `.semantic_mask`, `.depth`, `.texts` (OCR records: `line`, `text`, `confidence`, polygon).

`Boxes.data` columns: `[x1, y1, x2, y2, conf, cls]` (6 cols) or with track id inserted → 7 cols when `track_id` present (`__init__` `:1041-1058`; docstring says `[x1,y1,x2,y2,(optional)track_id,conf,cls]`). Accessors: `.xyxy` `:1061`, `.conf` `:1077` (column -2), `.cls` `:1093` (column -1), `.id` `:1099` (track), `.xywh`/`.xyxyn`/`.xywhn` normalized variants. All coordinates are in **original image pixels**.

### Export formats

`ultralytics/engine/exporter.py` `export_formats()` `:168` — table rows include: `torchscript`, `onnx` (args: batch, data, dynamic, quantize, opset, simplify, nms, fraction, embed), `openvino`, `engine` (TensorRT; adds workspace), `coreml`, `saved_model`, `pb`, `edgetpu`, `litert`, `nxp`, **`paddle` (PaddlePaddle, `:236-241`)**, `mnn`, `ncnn`, `imx`, `rknn`, `rdk`, `executorch`, `axelera`, `deepx`, `qnn`, `hailo`, plus more rows below `:295`.

### Model zoo / auto-download

- There is **no separate "hub" API** in 8.4.x — downloads happen transparently. `checks.check_model_file_from_stem` (`utils/checks.py:832`) maps a bare stem like `yolo26n` → `yolo26n.pt` if the stem is in `GITHUB_ASSETS_STEMS` (`utils/downloads.py:58`).
- `check_file` (`utils/checks.py:847`) downloads missing files from `https://github.com/ultralytics/assets/releases/download/v0.0.0/<name>.pt` (`ASSETS_URL`, `utils/__init__.py:79`) into `WEIGHTS_DIR` (`utils/__init__.py:1829`, configurable via `SETTINGS["weights_dir"]`). Also supports `http(s)://`, `gs://` (converted to public HTTPS), and `ul://` Ultralytics Platform URIs (signed URLs, `checks.py:869-888`).
- The asset allowlist is `GITHUB_ASSETS_NAMES` (`downloads.py:22-57`): `yolo26{n,s,m,l,x}[-cls|-seg|-sem|-pose|-obb|-depth|-ocr|-text|-reid.onnx|-objv1…]`, `yolov8/11/12` variants, `yoloe-*`, `sam*`, `rtdetr-*`, etc. A model name **not** in the list will attempt a direct URL/path resolution instead.
- `attempt_download_asset` (`downloads.py:541`) has retry/backoff for GitHub Releases HTTP 5xx bursts (`:450`).

## Integration contract

**Python API** (`ultralytics/__init__.py`):
```python
from ultralytics import YOLO
model = YOLO("yolo26n.pt")          # or .onnx/.engine/etc — predict-only for non-pt
det = model.predict("img.jpg", conf=0.25, iou=0.5, imgsz=640, device=0, stream=False)
track = model.track("video.mp4", persist=True)   # adds tracker cfg; default conf→0.1
model.export(format="onnx", dynamic=True, simplify=True, opset=17, quantize=16)
model.benchmark(data="coco8.yaml", imgsz=640, quantize=16, verbose=True)
```
`track()` (`engine/model.py:585-626`) delegates to `predict` with `mode="track"`, `batch=1`, `conf` floor 0.1, and registers a tracker from `ultralytics/cfg/trackers/` (`ultralytics-tracker.yaml`, `bytetrack.yaml`, `botsort.yaml`, … — `default.yaml:140`).

**CLI:** `yolo predict model=yolo26n.pt source=img.jpg imgsz=640 conf=0.25 device=0 stream=True save=True` — same args as the Python kwargs (`cfg/default.yaml` is the schema). `yolo cfg` prints all args.

**Input**: str path | URL | int webcam index | PIL | np.ndarray | torch.Tensor | list/tuple | video/stream URI. `predict` accepts `source=None` → defaults to bundled `bus.jpg`/`boats.jpg` asset with a warning (`model.py:549-551`).

**Output**: `list[Results]` (or generator when `stream=True`). `Results.summary()`/`to_df()`/`to_json()`/`to_csv()` give table/JSON exports. Boxes are `[x1,y1,x2,y2]` px in original image space; masks at native size; `speed` dict in ms/img.

**Model file formats**: `.pt` (full train+predict+export), exported formats predict-only (`model.py:292-301` raises TypeError otherwise). Exported ONNX carries metadata (`names`, `imgsz`, `kpt_shape`, `task`, `head`) readable via `session.get_modelmeta().custom_metadata_map` (`examples/python/ONNXRuntime/main.py:19-22`).

**Exported tensor I/O** (verify per-format): typical detect ONNX is `[1,3,H,W]` fp32/fp16 input → raw head tensor `[1, 4+nc, A]` grid rows (cx,cy,w,h + class scores) or end-to-end `[N,6+]` rows depending on `nms` export arg (`nms=None` external NMS = default; `nms=True` embeds NMS; `nms=False` NMS-free head). The canonical decoder is `examples/python/common/yolo_common.py:98` `postprocess()` — letterbox inversion via `(gain,left,top)` pad tuple, `cv2.dnn.NMSBoxesBatched` for NMS.

## Configuration (`ultralytics/cfg/default.yaml`)

| Key | Line | Default / meaning |
|---|---|---|
| `imgsz` | :16 | 640; predict/export may take `[h,w]` |
| `device` | :20 | `0`/`[0,1]` CUDA, `'cpu'`, `'mps'`, `'npu:0'`, `'xpu:0'`; `-1`/`[-1,-1]` = auto GPU(s); OpenVINO/LiteRT map `xpu`/`npu` to Intel GPU/NPU |
| `conf` | :55 | unset → predict 0.25, val 0.001 |
| `iou` | :56 | unset → predict/export 0.5, val 0.7 |
| `max_det` | :57 | predict 1000+, val 300 |
| `quantize` | :58 | `16`/`fp16`, `8`/`int8`, `32`/None; replaces deprecated `half`/`int8` |
| `nms` | :61 | tri-state: None=external NMS, True=embed NMS, False=NMS-free head |
| `vid_stride` | :67 | read every Nth video frame |
| `stream_buffer` | :68 | False=latest-frame low-latency streams |
| `augment` | :70 | TTA during predict |
| `agnostic_nms` | :71 | class-agnostic NMS |
| `classes` | :72 | filter by class id(s) |
| `tracker` | :140 | tracker yaml for `track()` |

Weights URLs: GitHub release assets under `github.com/ultralytics/assets` (see above); `ul://` Platform URIs; any HTTP/GS URL. Benchmark knobs: `model.benchmark(data, format, verbose, **kwargs)` → `ultralytics/utils/benchmarks.py:77` `benchmark()` returns a **Polars** table (file size, metric, inference time per format).

## Code snippets (verified from repo)

Predict (from `engine/model.py` docstrings `:536-539`, `:795-798`):
```python
model = YOLO("yolo26n.pt")
results = model.predict(source="path/to/image.jpg", conf=0.25)
for r in results:
    print(r.boxes.data)  # torch tensor [x1,y1,x2,y2,(track_id,)conf,cls]
```

Export + benchmark:
```python
model = YOLO("yolo26n.pt")
model.export(format="onnx", dynamic=True, simplify=True)
# → 'path/to/exported/model.onnx'
results = model.benchmark(data="coco8.yaml", imgsz=640, quantize=16)
```

Track:
```python
results = model.track(source="path/to/video.mp4", show=True)
for r in results:
    print(r.boxes.id)  # tracking IDs
```

Backend-free ONNX inference (real file `examples/python/ONNXRuntime/main.py`, 32 lines):
```python
import onnxruntime as ort, yolo_common as yolo
args = yolo.parse_args("yolo26n.onnx")
providers = [p for p in ("CUDAExecutionProvider","CPUExecutionProvider") if p in ort.get_available_providers()]
session = ort.InferenceSession(args.model, providers=providers)
meta = session.get_modelmeta().custom_metadata_map
names = ast.literal_eval(meta["names"]); imgsz = tuple(ast.literal_eval(meta["imgsz"]))
img = cv2.imread(args.source)
blob, pad = yolo.preprocess(img, imgsz, task, fp16="float16" in session.get_inputs()[0].type)
outputs = session.run(None, {session.get_inputs()[0].name: blob})
yolo.finish(img, yolo.postprocess(outputs, img, imgsz, task, names, args.conf, args.iou, pad, kpt_dim), args)
```

## Gotchas

- **AGPL-3.0** — see License section. Keep Ultralytics imports out of the public SaaS request path; serve exported artifacts instead.
- **Heavy deps**: `torch` (CPU wheel ~200 MB, CUDA ~2.5 GB+), `torchvision`, `opencv-python`, `pillow`, `pyyaml`, `polars`, `psutil`, `requests`, `scipy`, `ultralytics-thop`. Export extras pull `onnx`, `onnxsim`, `onnxruntime`, `openvino`, `tensorrt`, `coremltools`, `tensorflow` — install only what you need (`pip install "ultralytics[export]"` pulls a lot).
- **Auto-download**: first `YOLO("yolo26n.pt")` hits GitHub Releases; offline/air-gapped use fails unless weights are pre-placed in `WEIGHTS_DIR`. `.pt` sizes vary (n→x roughly tens→hundreds of MB); there is no size check before download.
- **`conf`/`iou` are `None` by default**, not 0.25/0.5 — the predictor fills them; if you introspect `model.predictor.args` before predict you see `None`.
- **Device selection**: pass `device=0` (int) for CUDA GPU 0, `'cpu'`, `'mps'`; `-1` means "auto pick GPU" — surprising. Non-`.pt` formats must pass `device` explicitly for CUDA/MPS (`model.py:299-300`).
- **`half`/`int8` are deprecated** → use `quantize=16`/`quantize=8` (`default.yaml:58`, `_handle_deprecation` in `engine/model.py:558`).
- **Exported model predict drops task args**: `.onnx` loaded directly loses training-time `imgsz` unless stored in metadata (read via `custom_metadata_map`); `imgsz` mismatch silently degrades accuracy.
- **NMS**: by default `nms=None` → raw head output, so raw ONNX output needs external NMS (see `yolo_common.postprocess`); exported `nms=True` embeds NMS but changes the output schema.
- **`stream=True` is a generator** — don't index it; and without it all frames accumulate in RAM (`predictor.py:81-85`).
- **Task inference**: the `task` is guessed from model/task; for custom-trained `.pt` the checkpoint stores args — overriding `imgsz`/`conf` via kwargs still works.
- **RT-DETR/YOLOE/SAM differ**: `prompts` kwarg for SAM-type/YOLOE visual prompts (`model.py:559,581`); RT-DETR outputs `[300,6]` normalized xywh rows needing no NMS (`yolo_common.py:116-120`).
- Version is 8.4.x with `yolo26` as the flagship model family — older tutorials referencing `yolov8`/`yolo11` still work (all in asset list) but API renamed precision arg.

## Minimal runnable recipe

```bash
pip install ultralytics onnxruntime opencv-python numpy   # CPU-only torch ok for smoke test
```

```python
from ultralytics import YOLO
model = YOLO("yolo26n.pt")                    # auto-downloads from GitHub assets (~ tens of MB)
results = model.predict("https://ultralytics.com/images/bus.jpg", imgsz=640, device="cpu")
for r in results:
    for box in r.boxes:                      # [x1,y1,x2,y2,conf,cls]
        print(box.xyxy.tolist(), box.conf.item(), box.cls.item(), r.names[int(box.cls)])
```

Export-then-serve (AGPL-safe serving path):
```python
model.export(format="onnx", imgsz=640, simplify=True, opset=17)
# serve yolo26n.onnx with onnxruntime; reuse examples/python/common/yolo_common.py
# (or reimplement letterbox + NMS — ~100 lines)
```
