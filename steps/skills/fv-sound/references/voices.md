# Voices

## Which one
| | Good at | Not good at |
|---|---|---|
| **Kokoro** (free, on this computer) | English narrator: natural pauses, small, quick. `af_heart` is a good first one | feeling on request; our build speaks English only |
| **Qwen3-TTS** (free, on this computer, about 6 GB of memory) | Spanish and other languages, invented characters, "like a secret", "tired and funny" | English narrator: a described woman sounded like a child |
| **ElevenLabs** (the user's account, costs credits) | many voices, effects, music | anything without asking first |
| **The user's own recording** | nothing is more real | |

The voice is the user's choice. Suggest one, send two or three with the same two lines, and let them listen. Never copy a real person or a known character; invent one.

Kokoro: `framevise say "It rains again." voice.wav --voice bm_george`. It also prints the second of each word. When it cannot say a word, add how it sounds in common English words: `--as 'nginx=engine X'`, once for each such word.

Never run a voice model and a render together on a small computer.

## Describing a voice (Qwen)
One nice sentence makes every voice high and young. Write it in fields, and say **what the voice does**, not only who it is:

> gender: female. age: over 85. pitch: low, creaky. texture: hoarse, raspy, worn out. speed: slow and uneven. behaviour: shakes, stops to breathe.

"75 years old, warm" gave a mother. The lines above gave a grandmother. Make three of each, measure the pitch, listen, keep one.

**The same character for a whole story:** the first good take becomes the reference for the Base model, with its exact text. Eight lines stayed the same person. The mood then follows the reference and cannot be directed for each line: make one reference for each mood.

## ElevenLabs from the command line
It is the user's account: say what it will cost and ask, each time.
```sh
elevenlabs user subscription get --format json                       # credits left
elevenlabs voices --help                                             # find a voice
elevenlabs text-to-speech convert --voice-id ID --model-id MODEL --text "..." --dry-run
elevenlabs text-to-speech convert_with_timestamps ...                # gives the second of each letter
elevenlabs text-to-sound-effects convert --text "..." --duration-seconds 1.5 -o out.mp3
```
`--dry-run` checks a request without spending. Keep the text, the voice, the seed and the command beside the file. `--previous-text` and `--next-text` keep one tone over several lines. Never print the key.

## Every voice
- Check the words with a speech reader. It finds wrong words and never a wrong feeling.
- Do not slow a voice down; write shorter lines.
- Cut the air at both ends, leave the breath inside.
- Write numbers and names as they are spoken.
