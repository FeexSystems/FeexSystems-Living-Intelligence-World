# PaddleClas — Research Dossier

Source: `https://github.com/PaddlePaddle/PaddleClas` (shallow clone @ `main`, `.agent-mining/paddleclas`). Version: `version.txt` = **2.6.0**. License: **Apache-2.0** (`LICENSE`, verified — standard Apache 2.0 text).

## Role in a document/vision pipeline

PaddleClas is PaddlePaddle's image-classification toolkit: ImageNet-1k models (ResNet, MobileNetV3, PPLCNet/PP-LCNet, ViT/DeiT, etc.) plus the PULC suite of production classifiers (person/vehicle/helmet/traffic-sign/attribute/language/text-orientation) and the PP-ShiTu image-search pipeline (mainbody detect → embed → gallery retrieval). In a document-understanding stack it serves as the cheap "what is this region/document type" gate before expensive OCR/VLM stages — e.g. classify a page region as text/table/figure/seal via PULC `text_image_orientation`/`language_classification` or a fine-tuned ImageNet model, or run `person_exists`-style binary gates. It is **classification only** — no detection/segmentation in the wheel API except PP-ShiTu's person-mainbody detector.

## Architecture

Repo layout (the pip wheel `paddleclas` maps `packages=['paddleclas']` with `package_dir={'paddleclas': ''}` — `setup.py:19-20` — i.e. the **repo root is the package**):

- `paddleclas.py` (root of package, 831 lines) — high-level `PaddleClas` facade + CLI (`main()`), model-name registry, download logic.
- `ppcls/` — training/eval codebase: `ppcls/arch/` (backbones incl. PPLCNet, PP-LCNet heads via `ppcls/arch/classification`), `ppcls/engine/engine.py` (train/eval loop used by `tools/eval.py`, `tools/infer.py`, `tools/export_model.py`), `ppcls/configs/` (per-model YAML, e.g. `ImageNet/ResNet/ResNet50_vd.yaml`).
- `deploy/python/` — inference-side `ClsPredictor` (`predict_cls.py`), `SystemPredictor` (`predict_system.py` for PP-ShiTu), `build_gallery.py` (vector index), `preprocess.py`/`postprocess.py`/`det_preprocess.py`/`predict_det.py`/`predict_rec.py`.
- `deploy/configs/` — inference configs: `inference_cls.yaml` (generic ImageNet cls), `inference_general.yaml` (ShiTu/gallery), `PULC/<model>/inference_<model>.yaml` per PULC model.
- `deploy/` deployment artifacts: `paddle2onnx/` (ONNX conversion guide), `paddleserving/` (Paddle Serving client/server protos), `hubserving/`, `fastdeploy/` (CPU/GPU/Ascend/RK/AMLogic/web…), `cpp/`, `cpp_shitu/`, `lite/`, `lite_shitu/`, `vector_search/` (faiss gallery), `shell/` scripts.
- `tools/` — `train.py`, `eval.py`/`eval.sh`, `infer.py`, `export_model.py`, `run.sh`.

Inference path (backbone → head):
1. `PaddleClas.__init__` (`paddleclas.py:563-610`) → `_check_input_model` (`:617-662`) resolves `model_name` against `IMN_MODEL_SERIES` / `PULC_MODELS` / `SHITU_MODELS`, or validates a local dir containing `inference.pdmodel` + `inference.pdiparams` → `model_type` ∈ `imn|pulc|shitu|custom`.
2. `check_model_file` (`:511-556`) auto-downloads `*_infer.tar` from `paddle-imagenet-models-name.bj.bcebos.com` into `~/.paddleclas/inference_model/{IMN,PULC,PP-ShiTu}/<name>/` if missing.
3. `init_config` (`:229-340`) picks `deploy/configs/inference_cls.yaml` (imn/custom) or `deploy/configs/PULC/<name>/inference_<name>.yaml`, overrides `cfg.Global.*` from kwargs (`batch_size`, `use_gpu`, `use_tensorrt`, `use_fp16`, `enable_mkldnn`, `cpu_num_threads`, `gpu_mem`, `resize_short`→PreProcess ResizeImage, `crop_size`→CropImage, `topk`→PostProcess.Topk, `class_id_map_file`, `save_dir`→SavePreLabel).
4. `ClsPredictor.predict` (`deploy/python/predict_cls.py:69-107`): runs `PreProcess.transform_ops` (ResizeImage→CropImage, i.e. resize-short + center-crop) per image, `predictor.get_input_handle(...).copy_from_cpu(image)`, `predictor.run()`, then `postprocess` (Topk → `class_ids`, `scores`, `label_names`).
5. `PaddleClas.predict()` (`paddleclas.py:795-809`) dispatches `predict_type="cls"` → `predict_cls` (line 664-733, batched generator over `batch_size`) or `"shitu"` → `predict_shitu` (line 735-793, single image → detect mainbody → embed → faiss gallery search).

## Integration contract

Python API (`docs/en/inference_deployment/whl_deploy_en.md` is canonical):

```python
from paddleclas import PaddleClas

clas = PaddleClas(model_name='ResNet50')          # auto-downloads to ~/.paddleclas/
result = clas.predict(infer_imgs)                  # generator!
print(next(result))
# -> [{'class_ids': [8,7,86,82,80],
#      'scores': [0.97968, 0.02028, 3e-05, 1e-05, 0.0],
#      'label_names': ['hen','cock','partridge','ruffed grouse...','black grouse'],
#      'filename': 'docs/images/inference_deployment/whl_demo.jpg'}]
```

- `PaddleClas.__init__(build_gallery=False, gallery_image_root=None, gallery_data_file=None, index_dir=None, model_name=None, inference_model_dir=None, **kwargs)` (`paddleclas.py:563-570`). Kwargs actually consumed by `init_config` (`:253-338`): `use_gpu` (bool; default per config — docs say True), `batch_size`, `topk` (default 5), `use_tensorrt`, `use_fp16`, `enable_mkldnn`, `cpu_num_threads`, `gpu_mem`, `resize_short`, `crop_size`, `class_id_map_file`, `save_dir` (pre-label output), `infer_imgs`, `index_dir`, `data_file`, `override` (config overrides), plus attribute postprocess extras (`color_threshold`, `type_threshold`, etc.). Doc lists `threshold` but code reads `kwargs["thresh"]` (`:300`) — see gotchas.
- `predict(input_data, print_pred=False, predict_type="cls")` — `input_data` is `str` (image path, **directory of images**, or http(s) URL — downloaded to `~/.paddleclas/images/tmp.jpg`) or `np.ndarray` **RGB** (`cv2.imread(...)[:, :, ::-1]`; BGR is wrong). Returns a **generator** yielding `List[Dict]` per batch; each dict: `class_ids: List[int]`, `scores: List[float]`, `label_names: List[str]`, `filename: str` (added in `predict_cls`, `:721-722`). For attribute postprocesses the dict shape differs (attribute scores).
- `predict_type="shitu"` (PP-ShiTu): single image only; returns list of dicts with mainbody detection + `rec_score`/`rec_text`/`rec_bbox` + gallery `gallary_res` nearest matches (see `deploy/python/predict_system.py`). `build_gallery=True` + `gallery_image_root`/`gallery_data_file`/`index_dir` builds the faiss index instead of predicting.
- Custom model: `PaddleClas(inference_model_dir='./inference/')` where dir contains `inference.pdmodel` + `inference.pdiparams` (export via `tools/export_model.py`).

CLI (`args_cfg`, `paddleclas.py:343-426`; entry `paddleclas = "paddleclas.paddleclas:main"`):
```bash
paddleclas --model_name=ResNet50 --infer_imgs=img.jpg
paddleclas --model_name=person_exists --infer_imgs=dir/ --batch_size 2
paddleclas --model_name=ViT_base_patch16_384 --infer_imgs=img.jpg --resize_short=384 --crop_size=384
paddleclas --inference_model_dir=./inference/ --infer_imgs=img.jpg
paddleclas --model_name=ResNet50 --infer_imgs=img.jpg --use_gpu false --enable_mkldnn true --topk 3
```
Flags: `--model_name`, `--infer_imgs`, `--inference_model_dir`, `--predict_type cls|shitu`, `--use_gpu`, `--gpu_mem`, `--enable_mkldnn`, `--cpu_num_threads`, `--use_tensorrt`, `--use_fp16`, `--batch_size`, `--topk`, `--class_id_map_file`, `--threshold`, `--color_threshold`, `--type_threshold`, `--save_dir`, `--resize_short`, `--crop_size`, `--build_gallery`, `--index_dir`, `--data_file`, `-o/--override`.

## Configuration

- **Model selection**: `model_name` must exactly match a registry entry — IMN names (`IMN_MODEL_SERIES`, `paddleclas.py:48-190`+): ResNet{18..152}/SE_ResNet/_vd/_ssld variants, MobileNetV1/V2/V3 (+ssld), **PPLCNet_x0_25 … PPLCNet_x2_5** (`:121-124`), **PPLCNetV2_base / _ssld** (`:125`), EfficientNet(+b0_small, b7), DenseNet, Inception v3/v4, Xception, DPN, HRNet?, ShuffleNetV2, GhostNet, **ESNet**, CSPNet/CSPDarkNet53, RegNetX/Y, ViT/DeiT/Swin/CSWin/PVTv2/LeViT/MobileViT/ReXNet/HarDNet/MixNet, Res2Net, etc. PULC names: `person_exists`, `person_attribute`, `safety_helmet`, `traffic_sign`, `vehicle_attribute`, `car_exists`, `text_image_orientation`, `textline_orientation`, `language_classification` (docs `whl_deploy_en.md:127-139`). Unknown names → `InputModelError` with fuzzy `similar_model_names` suggestions (`:640-648`).
- **PP-LCNet naming**: inference names use `PPLCNet_*` / `PPLCNetV2_base` (docs market them as "PP-LCNet"); training configs live under `ppcls/configs/ImageNet/PPLCNet*/`. PP-LCNet is MKLDNN/CPU-optimized; PPLCNetV2 targets Intel CPU+OpenVINO (`docs/en/models/PP-LCNetV2_en.md`).
- **Device/precision**: `use_gpu` bool (auto-falls-back to CPU with warning if paddle lacks CUDA, `:258-261`), `use_tensorrt`, `use_fp16`, `enable_mkldnn`, `cpu_num_threads`, `gpu_mem`. Input size is fixed by config: default ResizeImage `resize_short` + CropImage `crop_size` (256×256 typical for cls configs); ViT/DeiT 384 models need `--resize_short=384 --crop_size=384`.
- **PostProcess**: `Topk` (`topk`, `class_id_map_file` — default ImageNet-1k labels at `ppcls/utils/imagenet1k_label_list.txt`), `ThreshOutput` (binary PULC gates), attribute postprocesses (PersonAttribute/VehicleAttribute/TableAttribute/FaceAttribute) returning different dict shapes.
- **Model download**: `*_infer.tar` from `paddle-imagenet-models-name.bj.bcebos.com/dygraph/inference/` → `~/.paddleclas/inference_model/…`; extracted to keep only `inference.pdmodel`, `inference.pdiparams`, `inference.pdiparams.info`.

## Code snippets (verbatim from repo docs)

`docs/en/inference_deployment/whl_deploy_en.md:53-58`:
```python
from paddleclas import PaddleClas
clas = PaddleClas(model_name='ResNet50')
infer_imgs='docs/images/inference_deployment/whl_demo.jpg'
result=clas.predict(infer_imgs)
print(next(result))
```

PULC binary classifier (`whl_deploy_en.md:92-95`):
```python
import paddleclas
model = paddleclas.PaddleClas(model_name="person_exists")
result = model.predict(input_data="pulc_demo_imgs/person_exists/objects365_01780782.jpg")
print(next(result))
# -> [{'class_ids': [0], 'scores': [0.9955...], 'label_names': ['nobody'], 'filename': ...}]
```

Custom local inference model (`whl_deploy_en.md:219-224`):
```python
from paddleclas import PaddleClas
clas = PaddleClas(inference_model_dir='./inference/')
result=clas.predict(infer_imgs)
print(next(result))
```

np.ndarray input, RGB required (`whl_deploy_en.md:277-282`):
```python
import cv2
from paddleclas import PaddleClas
clas = PaddleClas(model_name='ResNet50')
infer_imgs = cv2.imread("docs/en/inference_deployment/whl_demo.jpg")[:, :, ::-1]
result=clas.predict(infer_imgs)
print(next(result))
```

ONNX export+deploy (`deploy/paddle2onnx/readme_en.md`):
```bash
paddle2onnx --model_dir=./models/ResNet50_vd_infer/ \
  --model_filename=inference.pdmodel \
  --params_filename=inference.pdiparams \
  --save_file=./models/ResNet50_vd_infer/inference.onnx \
  --opset_version=10 --enable_onnx_checker=True

python3.7 deploy/python/predict_cls.py \
  -c deploy/configs/inference_cls.yaml \
  -o Global.use_onnx=True \
  -o Global.inference_model_dir=./models/ResNet50_vd_infer
```
(`predict_cls.py:70-99` implements the `use_onnx` branch via onnxruntime `predictor.run`.)

## Gotchas (what an LLM agent will get wrong)

1. **`predict()` is a generator** — `clas.predict(img)` alone does nothing; you must `next(result)` or `for r in result`. Each yield is a *batch list* of dicts, not a single dict.
2. **paddlepaddle is NOT in `requirements.txt`** — install it separately (`pip install paddlepaddle` CPU or the GPU index). Without it, `import paddleclas` fails at `import paddle` (`paddleclas.py:29`). requirements also pin `numpy==1.24.4` (py<3.13) / `==1.26.4` (py≥3.13) and `opencv-python<=4.6.0.66` — dependency conflicts are likely in modern envs.
3. **RGB vs BGR**: file paths are read with `cv2.imread` then `[:, :, ::-1]` internally; np arrays must be **RGB**. Feeding a raw cv2 BGR array silently degrades accuracy.
4. **`model_name` is exact-match** against a hardcoded registry — `ResNet50_vd` works, `resnet50` does not (fuzzy suggestions are only in the error message). PP-LCNet inference names are `PPLCNet_x1_0` style, not `PP-LCNet_x1_0`.
5. **`use_gpu` defaults to GPU** in configs; on CPU-only paddle it warns and falls back (`:258-261`) — don't assume CPU unless you check. MKLDNN is the big CPU lever for PPLCNet.
6. **Input size matters**: default cls config resizes short side + center-crops to a fixed square; ViT/DeiT/`*_384` models need explicit `resize_short=384, crop_size=384`. Wrong size → wrong accuracy or shape errors.
7. **`threshold` kwarg mismatch**: docs/CLI say `--threshold`, but `init_config` reads `kwargs["thresh"]` (`paddleclas.py:300`) — binary-gate thresholds may silently not apply through the wheel path.
8. **Repo root = package**: running from a source checkout, `import paddleclas` resolves to repo root (`__init__.py` at root). The wheel is self-contained; `ppcls`/`deploy` are subpackages *inside* `paddleclas`, not top-level imports.
9. **Wheel scope is narrow**: docs state the wheel supports only ImageNet1k + PULC classification — "does not support mainbody detection, feature extraction and vector retrieval" (`whl_deploy_en.md:3`). PP-ShiTu search exists but via `predict_type="shitu"`/`build_gallery`, a different mental model than `predict_cls`.
10. **Serving is heavyweight**: Paddle Serving docs target old versions (paddle-serving 0.7.0, paddle 2.2.x) and Linux-only; FastDeploy dir is the modern path. ONNX requires a manual `paddle2onnx` step — there is no `engine=` style switch inside the wheel API.

## Minimal runnable recipe

```bash
pip install paddlepaddle            # CPU build (or GPU wheel from Paddle index)
pip install paddleclas              # 2.6.0

# CLI (auto-downloads ResNet50 infer model to ~/.paddleclas/)
paddleclas --model_name=ResNet50 --infer_imgs=./photo.jpg --use_gpu false

# Python
python - <<'EOF'
from paddleclas import PaddleClas
clas = PaddleClas(model_name="PPLCNet_x1_0", use_gpu=False, topk=3)
for batch in clas.predict("./photo.jpg"):
    for r in batch:
        print(r["label_names"][0], r["scores"][0])
EOF
```
