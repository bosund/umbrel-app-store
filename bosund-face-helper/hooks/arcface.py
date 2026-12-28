"""Kører plugin'ets face_helper.py med InsightFace buffalo_l til ansigterne.

face_helper.py ændres ikke: filen her importerer den og udskifter kun de dele,
der finder ansigter (SCRFD i stedet for YuNet) og laver fingeraftryk (ArcFace
R50, 512 tal, i stedet for SFace, 128 tal). Alt andet (CLIP, body tags, søgning)
er uændret. Startes af bootstrap.py, når FACE_MODEL er buffalo_l.

Fingeraftryk fra de to modeller kan ikke sammenlignes. Gamle på 128 tal springes
over, så de ikke giver forkerte match, men ansigterne skal scannes igen.

Modellerne må kun bruges ikke-kommercielt.
"""
import base64
import os
import sys
import threading

import cv2
import numpy as np

sys.path.insert(0, os.environ.get("FACE_HELPER_DIR") or os.getcwd())
import face_helper as fh  # noqa: E402

if not hasattr(fh, "_second_look"):
    sys.exit("FACE_MODEL=buffalo_l kræver en nyere face_helper.py. Ret PLUGIN_REF til en nyere version af plugin'et.")

RECOGNIZER = os.path.join(fh.HERE, "models", "face_recognition_arcface_r50.onnx")
DIM = 512
# Øjne, næse og mundvige i det 112 x 112 billede, modellen er trænet på.
TEMPLATE = np.array([[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366],
                     [41.5493, 92.3655], [70.7299, 92.2041]], np.float32)

_session = None
_lock = threading.Lock()
_providers = fh._providers


def providers(ort):
    """Som face_helper.py, men også DirectML, så filen kan prøves på Windows."""
    if "DmlExecutionProvider" in ort.get_available_providers():
        return ["DmlExecutionProvider", "CPUExecutionProvider"]
    return _providers(ort)


def fingerprint(img, points):
    global _session
    matrix, _ = cv2.estimateAffinePartial2D(np.asarray(points, np.float32).reshape(5, 2), TEMPLATE, method=cv2.LMEDS)
    if matrix is None:
        return None
    face = cv2.warpAffine(img, matrix, (112, 112))
    blob = ((face[:, :, ::-1].astype(np.float32) - 127.5) / 127.5).transpose(2, 0, 1)[None]
    with _lock:
        if _session is None:
            ort = fh._onnxruntime()
            _session = ort.InferenceSession(RECOGNIZER, providers=providers(ort))
        emb = _session.run(None, {_session.get_inputs()[0].name: blob})[0].flatten()
    return emb / (np.linalg.norm(emb) or 1.0)


def faces_in(data):
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return []
    h, w = img.shape[:2]
    scale = min(1.0, fh.MAX_SIDE / max(h, w))
    if scale < 1.0:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    out = []
    # Opretstående først og derefter drejet, hvis der ikke er noget ansigt.
    for pic, row, back in fh._second_look(img, scale):
        emb = fingerprint(pic, row[4:14])
        if emb is None:
            continue
        box = back(row) if back else [float(v) for v in row[:4]]
        out.append({
            "box": [round(float(v) / scale) for v in box],
            "score": round(float(row[14]), 3),
            "emb": [round(float(v), 5) for v in emb],
        })
    return out


def is_new(q8):
    return len(base64.b64decode(q8)) == DIM


def q8(rows, dim=128):
    """face_helper.py regner med 128 tal pr. ansigt; her er det 512."""
    return _q8(rows, DIM)


def match_faces(faces, known):
    known = {pid: [e for e in embs if is_new(e)] for pid, embs in known.items()}
    known = {pid: embs for pid, embs in known.items() if embs}
    good = [i for i, f in enumerate(faces) if is_new(f)]
    out = [[None, 0.0, 0.0] for _ in faces]
    for i, hit in zip(good, _match([faces[i] for i in good], known)):
        out[i] = hit
    return out


def cluster_faces(faces, threshold, dim=128, center=False, **kw):
    if center:  # billeders fingeraftryk (CLIP), som også er på 512 tal
        return _cluster(faces, threshold, dim, center, **kw)
    good = [i for i, f in enumerate(faces) if is_new(f)]
    out = [[-1, 0.0] for _ in faces]
    for i, hit in zip(good, _cluster([faces[i] for i in good], threshold, DIM, center, **kw)):
        out[i] = hit
    return out


_q8, _match, _cluster = fh._q8, fh.match_faces, fh.cluster_faces
fh._providers = providers
fh._q8 = q8
fh.faces_in = faces_in
fh.match_faces = match_faces
fh.cluster_faces = cluster_faces


def main():
    args = sys.argv[1:]
    host = args[args.index("--host") + 1] if "--host" in args else "127.0.0.1"
    port = int(args[args.index("--port") + 1]) if "--port" in args else 11535
    server = fh.Server((host, port), fh.Handler)
    print(f"Face helper (buffalo_l) lytter på {host}:{port}", flush=True)
    threading.Thread(target=fh._check_gpu, daemon=True).start()
    server.serve_forever()


if __name__ == "__main__":
    main()
