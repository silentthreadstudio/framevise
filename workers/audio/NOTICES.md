# Notices

## Shipped with framevise

- misaki 0.9.4 by hexgrad, Apache License 2.0 (https://github.com/hexgrad/misaki, the licence text is in
  framevise's `LICENSE`). `fv_audio/long_words.py` holds a changed copy of its `G2P.__call__`: the loop over a
  word's pieces asks its lexicon only about the stretches that can answer, the branches for a fallback and for
  version 2.0 are left out, and nothing else of what it answers differs.

## Fetched at the user's request

None of these is shipped with framevise.

- Speech recognition: Parakeet TDT 0.6B v3 by NVIDIA, CC BY 4.0
  (https://creativecommons.org/licenses/by/4.0/). Converted to MLX by mlx-community.
  - NVIDIA's model: https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3
  - The conversion that is fetched: https://huggingface.co/mlx-community/parakeet-tdt-0.6b-v3
