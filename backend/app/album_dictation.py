"""Worker opcional do ditado local. Recebe PCM mono de 16 kHz pela entrada padrão."""
import json
import sys

if __name__ == "__main__":
    import numpy as np
    from faster_whisper import WhisperModel

    audio = np.frombuffer(sys.stdin.buffer.read(), dtype="<i2").astype(np.float32) / 32768
    model = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
    segments, _ = model.transcribe(audio, language="pt", beam_size=3, vad_filter=True,
                                   condition_on_previous_text=False)
    print(json.dumps(" ".join(s.text.strip() for s in segments).strip()))
