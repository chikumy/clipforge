# Real transcription with whisper.cpp (Windows PC, for testing)

whisper.cpp runs on your own computer: no API key, no per-minute cost, audio never leaves the machine. This is the test setup. Paying customers will need the same thing on a server (see the end).

I could not download whisper.cpp or a model from the build environment, so the steps below come from the project's public instructions, not from a run here. If a file name differs, trust the download page.

## 1. Get the program
1. Open https://github.com/ggml-org/whisper.cpp/releases and download the Windows zip for x64 (name looks like `whisper-bin-x64.zip`; pick the `cublas` one only if you have an NVIDIA graphics card).
2. Unzip it to `C:\whisper`. Inside, find `whisper-cli.exe` (older releases call it `main.exe`).

## 2. Get the model
Download one `.bin` file into `C:\whisper\models`:
- **Best quality (recommended): `ggml-large-v3-turbo.bin`**, about 1.6 GB. Needs about 4 GB free memory; on a PC without a graphics card expect a few times slower than real time.
- **Lighter: `ggml-small.bin`**, about 0.5 GB, faster, noticeably worse for Hindi.

Models are listed at https://huggingface.co/ggerganov/whisper.cpp/tree/main

## 3. Try it alone first
Take any short video or audio, make a 16 kHz WAV with ffmpeg (`ffmpeg -i video.mp4 -ac 1 -ar 16000 test.wav`), then in Command Prompt:

    C:\whisper\whisper-cli.exe -m C:\whisper\models\ggml-large-v3-turbo.bin -f test.wav -l hi

If Hindi text appears, whisper works. Use `-l auto` to let it detect the language, `-l en` for English.

## 4. Tell ClipForge to use it
In the worker's environment set:

    TRANSCRIBE_PROVIDER=whisper-cpp
    WHISPER_CPP_BIN=C:\whisper\whisper-cli.exe
    WHISPER_MODEL_PATH=C:\whisper\models\ggml-large-v3-turbo.bin
    WHISPER_LANGUAGE=hi

`WHISPER_LANGUAGE` defaults to `auto`. Mixed Hindi and English speech usually does better with `hi` than `auto`; try both on your own videos.

Running the whole ClipForge worker on Windows also needs Node, ffmpeg and Redis there; that is a bigger setup and is not covered here.

## Limits, honestly
- Quality on your real videos is unmeasured. Only the command line and result parsing are tested (with a stand-in program). Run step 3 on a real video before relying on it.
- Long videos on a PC without a graphics card can take longer than the video itself.
- Production: a server with a good CPU or an NVIDIA GPU, and the same three variables. Groq or another hosted service can be added later behind the same interface if load grows.
