"""Starter face helperen til Stash-plugin'et Better Organizing AI Add-on.

Gør det samme som plugin'ets face-helper/setup.sh, men i en container:
  1. Et venv med de faste pakkeversioner i /data/venv (kun første gang, eller
     når REQUIREMENTS ændres).
  2. face_helper.py hentes ved hver start fra plugin'ets repo i den version,
     PLUGIN_REF peger på. Kan den ikke hentes, bruges den gemte kopi.
  3. Modellerne hentes, hvis de mangler, og tjekkes mod plugin'ets SHA256SUMS.
  4. Starter helperen på 0.0.0.0:11535. Med FACE_MODEL=buffalo_l startes den
     gennem arcface.py, som bruger InsightFace buffalo_l til ansigterne.
"""
import hashlib
import os
import subprocess
import sys
import urllib.request

REQUIREMENTS = [
    "opencv-python-headless==5.1.0.95",
    "numpy==2.5.5",
    "onnxruntime==1.32.0",
    "tokenizers==0.23.3",
]

DATA = "/data"
VENV = os.path.join(DATA, "venv")
APP = os.path.join(DATA, "app")
MODELS = os.path.join(APP, "models")
REF = os.environ.get("PLUGIN_REF", "main")
REPO = f"https://raw.githubusercontent.com/OpenSourceLuffy/stash-plugins/{REF}/plugins/BetterTaggingAI/face-helper"
HF = "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main"
FACE_MODEL = os.environ.get("FACE_MODEL", "sface").strip().lower()
BUFFALO = "https://huggingface.co/immich-app/buffalo_l/resolve/d09715916a0778919a770c343533641e250b8699"
# (filnavn, URL, SHA256). Hentes kun med FACE_MODEL=buffalo_l.
BUFFALO_FILES = [
    ("face_detection_scrfd_10g.onnx", f"{BUFFALO}/detection/model.onnx",
     "5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91"),
    ("face_recognition_arcface_r50.onnx", f"{BUFFALO}/recognition/model.onnx",
     "4c06341c33c2ca1f86781dab0e829f88ad5b64be9fba56e56bc9ebdefc619e43"),
]

# (filnavn, URL, påkrævet). Påkrævede modeller skal matche SHA256SUMS.
MODEL_FILES = [
    ("face_detection_yunet_2023mar.onnx", f"{REPO}/models/face_detection_yunet_2023mar.onnx", True),
    ("face_recognition_sface_2021dec.onnx", f"{REPO}/models/face_recognition_sface_2021dec.onnx", True),
    ("nudenet_320n.onnx", f"{REPO}/models/nudenet_320n.onnx", True),
    ("clip_vit_b32_vision.onnx", f"{HF}/onnx/vision_model.onnx", True),
    # Søgning på beskrivelse; valgfri.
    ("clip_vit_b32_text_quantized.onnx", f"{HF}/onnx/text_model_quantized.onnx", False),
    ("clip_tokenizer.json", f"{HF}/tokenizer.json", False),
]


def log(msg):
    print(f"[bootstrap] {msg}", flush=True)


def download(url, dest):
    """Henter url til dest via en .part-fil. Returnerer True ved succes."""
    part = dest + ".part"
    try:
        with urllib.request.urlopen(url, timeout=60) as r, open(part, "wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        os.replace(part, dest)
        return True
    except Exception as e:  # noqa: BLE001
        log(f"Kunne ikke hente {url}: {e}")
        if os.path.exists(part):
            os.remove(part)
        return False


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def ensure_venv():
    py = os.path.join(VENV, "bin", "python")
    marker = os.path.join(VENV, ".requirements")
    wanted = "\n".join([sys.version] + REQUIREMENTS)
    if os.path.exists(py) and os.path.exists(marker) and open(marker).read() == wanted:
        return py
    log("Installerer Python-pakker (første start tager et par minutter)...")
    subprocess.run([sys.executable, "-m", "venv", "--clear", VENV], check=True)
    subprocess.run([py, "-m", "pip", "install", "--no-cache-dir", "-q", *REQUIREMENTS], check=True)
    with open(marker, "w") as f:
        f.write(wanted)
    return py


def ensure_helper():
    """Henter nyeste face_helper.py og SHA256SUMS; falder tilbage til den gemte kopi."""
    for name, url in (("face_helper.py", f"{REPO}/face_helper.py"), ("SHA256SUMS", f"{REPO}/models/SHA256SUMS")):
        dest = os.path.join(APP if name.endswith(".py") else MODELS, name)
        tmp = dest + ".new"
        if download(url, tmp):
            if name.endswith(".py"):
                try:
                    compile(open(tmp, encoding="utf-8").read(), name, "exec")
                except SyntaxError as e:
                    log(f"Ny {name} kan ikke læses ({e}); beholder den gamle.")
                    os.remove(tmp)
                    continue
            os.replace(tmp, dest)
        elif not os.path.exists(dest):
            sys.exit(f"{name} mangler og kunne ikke hentes. Tjek internetforbindelsen.")
        else:
            log(f"Bruger den gemte {name}.")


def ensure_models():
    sums = {}
    for line in open(os.path.join(MODELS, "SHA256SUMS")):
        parts = line.split()
        if len(parts) == 2:
            sums[parts[1]] = parts[0]
    files = list(MODEL_FILES)
    if FACE_MODEL == "buffalo_l":
        # Påkrævet: falder helperen stille tilbage til SFace, blandes to slags fingeraftryk.
        for name, url, digest in BUFFALO_FILES:
            sums[name] = digest
            files.append((name, url, True))
    for name, url, required in files:
        dest = os.path.join(MODELS, name)
        want = sums.get(name)
        ok = os.path.exists(dest) and os.path.getsize(dest) > 0 and (not want or sha256(dest) == want)
        if ok:
            continue
        log(f"Henter {name}...")
        if download(url, dest) and (not want or sha256(dest) == want):
            continue
        if os.path.exists(dest) and want:
            os.remove(dest)
            log(f"{name} har ikke den forventede checksum.")
        if required:
            sys.exit(f"{name} kunne ikke hentes korrekt.")
        log(f"{name} mangler; den funktion er slået fra.")


def main():
    if FACE_MODEL not in ("sface", "buffalo_l"):
        sys.exit(f"FACE_MODEL er {FACE_MODEL!r}, men skal være sface eller buffalo_l.")
    os.makedirs(MODELS, exist_ok=True)
    py = ensure_venv()
    ensure_helper()
    ensure_models()
    port = os.environ.get("FACE_HELPER_PORT", "11535")
    log(f"Starter face helper på 0.0.0.0:{port} med ansigtsmodellen {FACE_MODEL}")
    helper = os.path.join(APP, "face_helper.py")
    if FACE_MODEL == "buffalo_l":
        helper = os.path.join(os.path.dirname(os.path.abspath(__file__)), "arcface.py")
    os.chdir(APP)
    os.execv(py, [py, helper, "--host", "0.0.0.0", "--port", port])


if __name__ == "__main__":
    main()
