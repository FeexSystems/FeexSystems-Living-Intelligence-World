"""Stage 5 snippet — AGPL-safe ONNX inference for exported YOLO weights.

Adapted from ultralytics' own backend-free example
(.agent-mining/ultralytics/examples/python/ONNXRuntime/main.py +
examples/python/common/yolo_common.py). Only needs `onnxruntime` +
`opencv-python` — NO `import ultralytics` in the production path, which
keeps AGPL-3.0 obligations out of the serving process.

NOTE: yolo_common.py is itself AGPL-licensed upstream; for a clean-room
prod path, reimplement the ~100-line letterbox/NMS decode (the logic is
documented in research/ultralytics.md §Exported tensor I/O).

Prereq: model.export(format="onnx", dynamic=True, simplify=True)
"""
import ast

import cv2
import numpy as np
import onnxruntime as ort


def letterbox(img, new_shape=(640, 640), color=114):
    """Resize keeping aspect ratio, pad to new_shape. Returns (img, (gain, left, top))."""
    h, w = img.shape[:2]
    gain = min(new_shape[0] / h, new_shape[1] / w)
    nw, nh = int(w * gain), int(h * gain)
    resized = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
    pad_w, pad_h = new_shape[1] - nw, new_shape[0] - nh
    left, top = pad_w // 2, pad_h // 2
    canvas = np.full((new_shape[0], new_shape[1], 3), color, np.uint8)
    canvas[top:top + nh, left:left + nw] = resized
    return canvas, (gain, left, top)


def preprocess(img_bgr, imgsz=(640, 640)):
    canvas, pad = letterbox(img_bgr, imgsz)
    rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)
    blob = rgb.transpose(2, 0, 1)[None].astype(np.float32) / 255.0
    return blob, pad


def postprocess_nms(outputs, pad, conf_thres=0.25, iou_thres=0.5):
    """Decode raw detect head [1, 4+nc, A] -> boxes. Simplified NMS decode;
    for production use the exact yolo_common.postprocess semantics
    (research/ultralytics.md documents output variants incl. nms=True)."""
    gain, left, top = pad
    pred = outputs[0]  # [1, 4+nc, A] or [1, A, 4+nc] — check model
    pred = np.transpose(pred, (0, 2, 1))[0]  # -> [A, 4+nc]
    boxes = pred[:, :4]
    scores = pred[:, 4:]
    cls = scores.argmax(1)
    conf = scores.max(1)
    keep = conf > conf_thres
    xywh = boxes[keep]
    # cxcywh -> xyxy in letterboxed space, then un-pad to original pixels
    x1 = (xywh[:, 0] - xywh[:, 2] / 2 - left) / gain
    y1 = (xywh[:, 1] - xywh[:, 3] / 2 - top) / gain
    x2 = (xywh[:, 0] + xywh[:, 2] / 2 - left) / gain
    y2 = (xywh[:, 1] + xywh[:, 3] / 2 - top) / gain
    return list(zip(x1.tolist(), y1.tolist(), x2.tolist(), y2.tolist(),
                    conf[keep].tolist(), cls[keep].tolist()))


def main(onnx_path: str, image_path: str):
    providers = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider")
                 if p in ort.get_available_providers()]
    session = ort.InferenceSession(onnx_path, providers=providers)
    meta = session.get_modelmeta().custom_metadata_map
    names = ast.literal_eval(meta["names"])
    imgsz = tuple(ast.literal_eval(meta.get("imgsz", "[640, 640]")))

    img = cv2.imread(image_path)
    blob, pad = preprocess(img, imgsz)
    outputs = session.run(None, {session.get_inputs()[0].name: blob})
    for box in postprocess_nms(outputs, pad):
        print(f"{names[int(box[5])]}: conf={box[4]:.2f} box={box[:4]}")


if __name__ == "__main__":
    import sys
    main(sys.argv[1], sys.argv[2])
