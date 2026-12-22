"""The optional install groups: what a voice task needs beyond the mixer's own packages."""

import importlib.util

from .mix import JobError

# The modules each group provides. Speaking and aligning install apart: neither needs the other.
GROUPS = {
    "speaking": ("mlx", "mlx_audio", "misaki", "spacy", "num2words", "en_core_web_sm"),
    "aligning": ("mlx", "mlx_audio"),
}


def require(task: str, group: str) -> None:
    """Fails the job when any of the group's modules is absent. Nothing is imported or fetched."""
    missing = [m for m in GROUPS[group] if importlib.util.find_spec(m) is None]
    if missing:
        raise JobError(
            f"{task} needs the {group} install group, which is not installed (missing: {', '.join(missing)}): "
            f"run `uv sync --project workers/audio --inexact --group {group}`"
        )
