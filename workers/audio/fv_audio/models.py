"""The pinned models, where they sit, and the one command that downloads them.

They go in the engine's model folder, `<engine home>/models`, where the home is `FRAMEVISE_HOME` or the
user's default (packages/engine/src/client/paths.ts). No task downloads anything: `fetch-models <group>`
does, when the user runs it."""

import argparse
import json
import os
import sys
from dataclasses import dataclass
from pathlib import Path

from .groups import require
from .mix import JobError


@dataclass(frozen=True)
class Model:
    repo: str
    revision: str
    files: tuple[str, ...]  # what is downloaded and must be there
    megabytes: int

    def folder(self) -> Path:
        home = os.environ.get("FRAMEVISE_HOME") or Path.home() / "Library" / "Application Support" / "framevise"
        return Path(home) / "models" / self.repo.replace("/", "--") / self.revision


VOICES = tuple(
    f"voices/{v}.safetensors"
    for v in (
        "af_alloy af_aoede af_bella af_heart af_jessica af_kore af_nicole af_nova af_river af_sarah af_sky "
        "am_adam am_echo am_eric am_fenrir am_liam am_michael am_onyx am_puck am_santa "
        "bf_alice bf_emma bf_isabella bf_lily bm_daniel bm_fable bm_george bm_lewis"
    ).split()
)

KOKORO = Model(
    "mlx-community/Kokoro-82M-bf16",
    "a71e4d38b236d968966a2002c4c895dbd12b1c3c",
    ("config.json", "kokoro-v1_0.safetensors", *VOICES),
    342,
)

ALIGNER = Model(
    "mlx-community/Qwen3-ForcedAligner-0.6B-8bit",
    "0e1a68e91d815300c7c9754b2a7639378b23db15",
    (
        "chat_template.json",
        "config.json",
        "generation_config.json",
        "merges.txt",
        "model.safetensors",
        "model.safetensors.index.json",
        "preprocessor_config.json",
        "tokenizer_config.json",
        "vocab.json",
    ),
    1277,
)

PARAKEET = Model(
    "mlx-community/parakeet-tdt-0.6b-v3",
    "ed2b7e8c15f9aaa0b5772e2efb986255eaef7e15",
    ("config.json", "model.safetensors"),  # the vocabulary is in the config
    2509,
)

MODELS = {"speaking": KOKORO, "aligning": ALIGNER, "transcribing": PARAKEET}


def _raise(error: OSError) -> None:
    raise error


def _could_run(folder: Path) -> Path | None:
    """The first thing in a model folder that could run code, or that cannot be checked for it."""
    try:
        for root, dirs, files in os.walk(folder, onerror=_raise):
            for path in (Path(root) / name for name in dirs):
                if path.is_symlink():  # what is behind it is not walked
                    return path
            for path in (Path(root) / name for name in files):
                suffix = path.suffix.lower()  # the Mac's file system ignores case
                if suffix == ".py":
                    return path
                if suffix == ".json":
                    keys: set[str] = set()
                    try:
                        # Parsed, not searched: a key may be written with escapes.
                        json.loads(path.read_text(encoding="utf-8"), object_hook=lambda o: keys.update(o) or o)
                    except (OSError, ValueError, RecursionError):
                        return path
                    if "auto_map" in keys:
                        return path
    except OSError as e:  # a folder that cannot be listed cannot be checked
        return Path(e.filename or folder)
    return None


def installed(group: str) -> Path:
    """The group's model folder, complete and holding nothing that could run; a JobError otherwise."""
    model = MODELS[group]
    folder = model.folder()
    if not all((folder / f).is_file() for f in model.files):
        raise JobError(
            f"the model {model.repo} is not in {folder}: run `uv run --project workers/audio fetch-models {group}` "
            f"to download it ({model.megabytes} MB)"
        )
    # mlx-audio loads the aligner's tokenizer with trust_remote_code=True. That runs a model folder's own
    # Python only when a JSON file maps a class to it, so a folder with either, or a linked folder, is refused.
    code = _could_run(folder)
    if code is not None:
        raise JobError(f"the model folder {folder} may run its own code ({code.name}): delete it and fetch again")
    return folder


def offline() -> None:
    """No library may reach Hugging Face from here on. Call before importing one."""
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"


def release_freed_memory() -> None:
    """MLX keeps freed buffers to reuse them, which counts against the machine. A worker runs one job."""
    import mlx.core as mx

    mx.set_cache_limit(0)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="fetch-models", description="Download a task's model at its pinned revision.")
    ap.add_argument("group", choices=sorted(MODELS))
    group = ap.parse_args(argv).group
    model = MODELS[group]
    try:
        require("fetch-models", group)
    except JobError as e:
        print(e, file=sys.stderr)
        return 1
    from huggingface_hub import snapshot_download

    print(f"downloading {model.repo} ({model.megabytes} MB) to {model.folder()}", file=sys.stderr)
    snapshot_download(model.repo, revision=model.revision, local_dir=model.folder(), allow_patterns=list(model.files))
    print(installed(group))
    return 0


if __name__ == "__main__":
    sys.exit(main())
