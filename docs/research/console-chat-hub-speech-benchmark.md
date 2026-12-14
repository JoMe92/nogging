# Local German speech benchmark

Status: measurements in progress, run on 2026-12-14. This report records a
bounded CPU-only comparison on a Raspberry Pi 5. All model and audio files are
kept in `/tmp/cch-speech-benchmark`; no audio, generated speech, or product
code is stored in this repository. No cloud speech service is used.

## Host and runtime

- Raspberry Pi 5 Model B Rev 1.1, 16 GB RAM, 4 Cortex-A76 cores, aarch64.
- Raspberry Pi OS kernel `6.18.50+rpt-rpi-2712` (Debian build dated
  2026-09-11); Python `3.13.5`; Node.js `22.23.2`.
- CPU-only inference. The test process uses four CPU threads where the runtime
  exposes a thread setting. Model download and extraction time are excluded
  from startup and inference measurements.
- Runtime packages installed outside the checkout: `sherpa-onnx==2.0.4`,
  `piper-tts==1.9.1`, `moonshine-voice==0.1.6`, `numpy`, `soundfile`, and
  `psutil`. Exact model archive hashes and resolved package metadata will be
  added with the results.

## Inputs and licences

Recognition uses real German recordings from the **German (Germany) FLEURS
test split**, published by Google Research and FLEURS contributors under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The source is the
[FLEURS dataset](https://huggingface.co/datasets/google/fleurs), locale
`de_de`, `test.tsv` and `audio/test.tar.gz`. The report will identify the
selected clip filenames, transcript, duration, and sample rule. Clips are
downloaded only to temporary storage and will not be redistributed here.

Synthesis uses the German Piper `thorsten-medium` and `kerstin-low` voices.
Their model cards identify CC0; the benchmark will retain the model-card
references and checksums so the voice findings can be verified before any
redistribution. Generated WAV files are temporary and will not be committed.

## Candidates

| Candidate | Runtime and model | Quantization | State |
| --- | --- | --- | --- |
| Whisper small | sherpa-onnx offline recognizer, multilingual small | int8 encoder/decoder | Downloading |
| Moonshine German small | Official Moonshine Voice runtime | As provided by upstream package | Separate runtime check; sherpa-onnx documents Moonshine v1 as English-only and v2 without German |
| Parakeet TDT 0.6B v3 | sherpa-onnx NeMo transducer | int8 | Downloading |
| Piper Thorsten | Piper `de_DE-thorsten-medium` | Voice model as published | Pending |
| Piper Kerstin | Piper `de_DE-kerstin-low` | Voice model as published | Pending |

The requested sherpa-onnx Moonshine German combination is not documented as
available: its [Moonshine model page](https://k2-fsa.github.io/sherpa/onnx/moonshine/models.html)
states that v1 is English-only, while its v2 list excludes German. The current
Moonshine project lists German streaming models in its
[available models](https://github.com/moonshine-ai/moonshine/blob/main/docs/models/available-models.md).
If the official local runtime works on this host, its measurements will be
reported separately and will not be described as sherpa-onnx results. The
model is not silently replaced with an English-only model.

## Method

1. Use five unique FLEURS test utterances selected by a documented deterministic
   rule. Record the source filename, exact transcript, and decoded WAV duration.
2. Measure recognizer startup from runtime process start through successful
   model initialization. For every selected clip, run three timed repetitions
   after one untimed warm-up. Do not include download, archive extraction, or
   audio resampling in the timed interval.
3. Use a fixed, written German text for synthesis. For each voice, measure
   process/model startup separately, then synthesize the same text three times.
   Measure RTF as synthesis latency divided by generated WAV duration.
4. Report per-clip latency and RTF (inference seconds divided by source audio
   seconds), plus median and range. Record process CPU use, peak RSS, and system
   load during each candidate run, together with thread count and thermal or
   throttling state.
5. Run each candidate in a fresh process, sequentially, with no other
   benchmark process active. Keep transcripts, generated samples, and model
   files in `/tmp`; only measurements and source identifiers go in this report.

For every run, retain the wall-clock start/end times, exit status, runtime and
model versions, quantization, selected CPU thread count, and output checksum
for generated WAVs (the WAVs themselves remain temporary). A model that fails
to load or complete a clip gets a failure row with the command, error class,
and point of failure; it is not assigned a latency or recommendation.

The report compares timing and load only. It does not claim recognition
accuracy from this five-utterance sample, and it does not rank voices by
subjective quality. RTF above `1.0` means that processing took longer than the
source audio (or, for synthesis, longer than the generated audio). CPU
percentage is process CPU utilization with 100% representing one fully used
core; system load is the host's one-minute load average sampled around the run.
Peak memory is the maximum resident set size of the candidate process. The
ambient desktop and other host processes are not included in the benchmark's
process RSS.

The final tables will include startup once per fresh process and one row per
selected recording or synthesis utterance. Per-clip repetitions will show the
median and range instead of only a pooled average, so one unusually short or
long clip does not hide variation.

Results, failures, unavailable model details, and reproducibility hashes will
be appended below after each candidate has been exercised.

## Results

Pending measurement run.

## Sources

- [sherpa-onnx Whisper documentation](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/whisper/index.html)
- [sherpa-onnx Parakeet model documentation](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/offline-transducer/nemo-transducer-models.html)
- [Official Moonshine model list](https://github.com/moonshine-ai/moonshine/blob/main/docs/models/available-models.md)
- [Thorsten CC0 voice model](https://huggingface.co/Thorsten-Voice/Piper-Thorsten-CC0)
- [Piper voice repository](https://huggingface.co/rhasspy/piper-voices)
