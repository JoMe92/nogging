# Local German speech benchmark

Status: complete, measured on 2026-12-14. This report records a bounded CPU-only
comparison on a Raspberry Pi 5. All model and audio files are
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
  `psutil`. The shell set `OMP_NUM_THREADS=4` and
  `OPENBLAS_NUM_THREADS=1`; Sherpa recognizers used four threads, Moonshine
  used its runtime default, and Piper used its runtime default.

## Inputs and licences

Recognition uses real German recordings from the **German (Germany) FLEURS
test split**, published by Google Research and FLEURS contributors under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The source is the
[FLEURS dataset](https://huggingface.co/datasets/google/fleurs), locale
`de_de`, `test.tsv` and `audio/test.tar.gz`. The report identifies the
selected clip filenames, duration, and sample rule. Clips are
downloaded only to temporary storage and will not be redistributed here.

Synthesis uses the German Piper `thorsten-medium` and `kerstin-low` voices.
Their model cards identify CC0; model-card references and checksums are recorded
below. Generated WAV files are temporary and will not be committed.

## Candidates

| Candidate | Runtime and model | Quantization | State |
| --- | --- | --- | --- |
| Whisper small | sherpa-onnx offline recognizer, multilingual small | int8 encoder/decoder | Completed |
| Moonshine German small | Official Moonshine Voice runtime | `quantized_26_08_24` | Completed separately; sherpa-onnx does not document German support |
| Parakeet TDT 0.6B v3 | sherpa-onnx NeMo transducer | int8 | Completed |
| Piper Thorsten | Piper `de_DE-thorsten-medium` | Voice model as published | Completed |
| Piper Kerstin | Piper `de_DE-kerstin-low` | Voice model as published | Completed |

The requested sherpa-onnx Moonshine German combination is not documented as
available: its [Moonshine model page](https://k2-fsa.github.io/sherpa/onnx/moonshine/models.html)
states that v1 is English-only, while its v2 list excludes German. The current
Moonshine project lists German streaming models in its
[available models](https://github.com/moonshine-ai/moonshine/blob/main/docs/models/available-models.md).
The official Moonshine Voice runtime provided a German small streaming model;
its measurements below are separate and are not described as sherpa-onnx
results. The model was not replaced with an English-only model.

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

The test loop retained exit status, runtime and model versions, quantization,
thread count, model and generated-WAV checksums. A model that fails to load or
complete a clip gets a failure record with the command, error class, and point
of failure; it is not assigned a latency or recommendation.

The report compares timing and load only. It does not claim recognition
accuracy from this five-utterance sample, and it does not rank voices by
subjective quality. RTF above `1.0` means that processing took longer than the
source audio (or, for synthesis, longer than the generated audio). CPU
percentage is process CPU utilization with 100% representing one fully used
core; system load is the host's one-minute load average sampled around the run.
Peak memory is the maximum resident set size of the candidate process. The
ambient desktop and other host processes are not included in the benchmark's
process RSS.

## Results

### Selected audio

The selection rule was the first five unique transcripts in the FLEURS `de_de`
test TSV, taking the first recording for each transcript. Filenames are source
IDs; every file is mono 16 kHz PCM. The TSV and audio archive hashes are listed
under Reproducibility.

| FLEURS test filename | Duration |
| --- | ---: |
| `17113436913741548046.wav` | 25.86 s |
| `4963712857525084701.wav` | 9.84 s |
| `12482370299689904904.wav` | 10.86 s |
| `14996476656149482093.wav` | 12.18 s |
| `14772366518870892058.wav` | 10.20 s |

### Recognition

Each candidate started in a fresh process, loaded once, warmed up on the first
clip, and then decoded each of the five clips three times. Startup is process
start through model initialization; the wall column is the full process run,
including the 15 measured decodes and one warm-up. All candidates returned
non-empty text on all 15 timed decodes. Text was not scored for accuracy.

| Candidate | Startup | Full run | Median RTF (range) | Peak RSS | Process CPU avg / peak | Host 1-minute load peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Moonshine German small streaming, official runtime | 0.531 s | 76.98 s | 0.322 (0.213–0.681) | 454.70 MiB | 283.1% / 383.7% | 6.36 |
| Whisper small multilingual int8, sherpa-onnx | 5.665 s | 396.21 s | 1.698 (1.273–3.055) | 1,386.70 MiB | 265.7% / 368.5% | 13.32 |
| Parakeet TDT 0.6B v3 int8, sherpa-onnx | 7.152 s | 68.13 s | 0.242 (0.195–0.395) | 1,298.36 MiB | 249.0% / 367.1% | 12.41 |

CPU percentages use 100% for one fully occupied core. Host load includes other
processes on the board; it is recorded as context, not attributed solely to
the recognizer. RTF is inference latency divided by source duration. Whisper
small int8 exceeded 1.0 on every clip and timed repetition; the overall
median was 1.698 and its worst measured value was 3.055. Moonshine and
Parakeet stayed below 1.0 in this sample.

Per-clip medians (latency and RTF across the three timed repetitions):

| Filename | Duration | Moonshine latency / RTF | Whisper latency / RTF | Parakeet latency / RTF |
| --- | ---: | ---: | ---: | ---: |
| `17113436913741548046.wav` | 25.86 s | 5.871 s / 0.227 | 35.531 s / 1.374 | 6.555 s / 0.253 |
| `4963712857525084701.wav` | 9.84 s | 2.319 s / 0.236 | 14.431 s / 1.467 | 2.323 s / 0.236 |
| `12482370299689904904.wav` | 10.86 s | 3.499 s / 0.322 | 19.625 s / 1.807 | 2.691 s / 0.248 |
| `14996476656149482093.wav` | 12.18 s | 4.451 s / 0.365 | 22.523 s / 1.849 | 3.012 s / 0.247 |
| `14772366518870892058.wav` | 10.20 s | 6.360 s / 0.624 | 30.845 s / 3.024 | 2.472 s / 0.242 |

### Synthesis

The same fixed German sentence was synthesized three times per voice in a
fresh process. The sentence was: “Der Raspberry Pi verarbeitet deutsche
Sprache lokal. Heute messen wir Startzeit, Antwortdauer, Systemlast und den
Spitzenbedarf an Arbeitsspeicher.” RTF is synthesis latency divided by
generated WAV duration.

| Voice | Startup | Median latency (range) | Output duration range | Median RTF (range) | Peak RSS | Process CPU avg / peak | Host 1-minute load peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Piper Thorsten medium | 1.276 s | 1.507 s (1.102–1.643) | 8.684–8.812 s | 0.172 (0.125–0.189) | 339.83 MiB | 271.8% / 368.1% | 8.88 |
| Piper Kerstin low | 0.965 s | 0.925 s (0.919–0.933) | 8.848–8.928 s | 0.104 (0.104–0.105) | 296.20 MiB | 286.2% / 368.9% | 8.19 |

### Availability and interpretation

- The requested Whisper, Parakeet, Thorsten, and Kerstin candidates all
  completed. No run failure occurred.
- Sherpa-onnx German Moonshine was unavailable in the documented sherpa model
  set. The official Moonshine German model completed under Moonshine Voice;
  this is a runtime difference and should be kept visible in comparisons.
- The optional whisper.cpp base/small run was not attempted. The required
  recognizer and voice comparisons were completed first; no result is inferred
  for whisper.cpp.
- This five-clip timing sample is not an accuracy evaluation, and it does not
  assess subjective voice quality. No candidate is turned into a product
  recommendation here.
- Model and clip downloads came from their public repositories. Audio was
  decoded only on the Pi; no speech service received audio. WAVs and generated
  samples remain in temporary storage and are not in Git.

### Board conditions observed after the runs

- CPU governor: `ondemand`; the four cores reported 2.4 GHz at the post-run
  check. `lscpu` reported a 1.5–2.4 GHz range.
- Sysfs CPU temperature readings after the benchmark were 69.4–72.7 °C.
  `vcgencmd get_throttled` could not read `/dev/vcio_gencmd`, so throttling
  status during the runs is unverified.
- The Pi host load was already shared with other processes. The table records
  each candidate's observed one-minute load peak rather than treating it as
  isolated benchmark CPU consumption.

### Reproducibility and licences

Package versions: `sherpa-onnx 2.0.4`, `moonshine-voice 0.1.6`, and
`piper-tts 1.9.1`. Model files were not committed. These SHA-256 values pin the
downloads used for this run:

| Artifact | Version/source | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| Whisper small multilingual int8 archive | sherpa-onnx `asr-models` release | 639,387,718 | `486a46afbb7ba798507190ffe02fea2dd726049af212e774537efac6afb210a6` |
| Parakeet TDT 0.6B v3 int8 archive | sherpa-onnx `asr-models` release | 487,211,443 | `1495e91b59d7fc53ddca91f3431758ec99f8fa253fdb0e1e851be0f72b14b0f9` |
| FLEURS German test audio archive | `google/fleurs`, revision `70bb2e84b976b7e960aa89f1c648e09c59f894dd` | 568,734,559 | `e86b42dfcdef749926cd92135045f87c25966c09e50d01c401adb04ee7d8628f` |
| FLEURS `test.tsv` | same dataset revision | 559,542 | `82fab72c58a347345675c238f2492bb997105a4ab45d69e2a2b34ed29082fa97` |
| Moonshine German small streaming | `quantized_26_08_24` | 121,800,823 total | See model file hashes below |
| Piper Thorsten medium ONNX | `rhasspy/piper-voices`, revision `8906ee338f2b6ae9049217f711d93875525f4eb6` | 63,221,984 | `fd270eb3d1ebf91d763f8a0f949b1b1bebdfefaea18c3aaf8577dd34536e064f` |
| Piper Kerstin low ONNX | same voice repository revision | 63,104,526 | `d352a7641892cebf2903859af94e9ba81a141110215fe3943bcda7f7da401b7a` |

The FLEURS dataset is CC BY 4.0; credit Google Research / FLEURS contributors
and retain the dataset link and licence. The Thorsten medium and Kerstin low
Piper model cards both state CC0, so those voice models may be redistributed
under their stated dedication. The Whisper weights follow the upstream MIT
licence; NVIDIA's Parakeet weights are CC BY 4.0; current Moonshine streaming
models are MIT. This report redistributes none of those files.

Moonshine model file hashes (all under
`download.moonshine.ai/model/small-streaming-de/quantized_26_08_24/`):

| File | SHA-256 |
| --- | --- |
| `adapter.ort` | `be438a3eb12ba3697a9e474d20f899e52d8e27b43a6fc4c4c809d2a099646744` |
| `cross_kv.ort` | `0c329cbf001bebbb9e34835e95676b9eb29e010405da46f65af511b8da16620e` |
| `decoder_kv.ort` | `7da8ac9a1da2a486158ccde88c756fd876bf7f11ef1c2ba14b80e8edcd30028c` |
| `encoder.ort` | `f31ef482f940e23af87906aeec986bf2e0a4862cad577bbc745264caab5a1858` |
| `frontend.model.ort` | `a93453223d93aa41d21691568cde3a01125fe00710a5f7004a825e1a322d3025` |
| `frontend.weights.ort` | `8b417e2e0ee762e34d7163d24383823bb8bd1d037fb6966c32b3f86a3de4961f` |
| `streaming_config.json` | `12d16c7f5ea6734d197b79baf47914ea7e996d6fca8d303a19aca10d0617cecc` |
| `tokenizer.bin` | `5725ad3771a1339802f8cebeda0fa8f7723f5282b1ee726c2544774d7399b9a7` |

Generated WAV output checksums (files remain under `/tmp/cch-speech-benchmark`):

| Voice / repetition | SHA-256 |
| --- | --- |
| Thorsten 1 | `c9863ff57cc7375123d30267b8f35fd0522d51205025f73ef7c741949143e30a` |
| Thorsten 2 | `62874a9c71941b773795828d769f04d6c36225f2a2f4e1d2cd79e22fe733ab16` |
| Thorsten 3 | `9b7e99d2257e9111f0bb8f47896c28cbada0ee068fbd5e020022309c54541711` |
| Kerstin 1 | `c7220620e5c0457cdd989a54fc64a8718aa3d0ee50bee84df3a6787d7eecddb4` |
| Kerstin 2 | `7bee0501de2127bd74eb913cd2b390e6364af76243bfc2131476ed10acc866c8` |
| Kerstin 3 | `b3ecca8d4bfd9b278eb820e8b8e58a322201d30dc4a83e976b14f2fe4fde6738` |


## Sources

- [sherpa-onnx Whisper documentation](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/whisper/index.html)
- [Whisper small model archive](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-small.tar.bz2)
- [sherpa-onnx Parakeet model documentation](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/offline-transducer/nemo-transducer-models.html)
- [Parakeet TDT 0.6B v3 int8 model archive](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2)
- [Official Moonshine model list](https://github.com/moonshine-ai/moonshine/blob/main/docs/models/available-models.md)
- [Moonshine German small streaming model revision](https://download.moonshine.ai/model/small-streaming-de/quantized_26_08_24/)
- [Whisper upstream licence](https://github.com/openai/whisper/blob/main/LICENSE)
- [NVIDIA Parakeet TDT 0.6B v3 model card](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3)
- [Pinned FLEURS German dataset revision](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/de_de)
- [Thorsten medium model card](https://huggingface.co/rhasspy/piper-voices/blob/8906ee338f2b6ae9049217f711d93875525f4eb6/de/de_DE/thorsten/medium/MODEL_CARD)
- [Kerstin low model card](https://huggingface.co/rhasspy/piper-voices/blob/8906ee338f2b6ae9049217f711d93875525f4eb6/de/de_DE/kerstin/low/MODEL_CARD)
- [Pinned Piper voice repository](https://huggingface.co/rhasspy/piper-voices/tree/8906ee338f2b6ae9049217f711d93875525f4eb6)
