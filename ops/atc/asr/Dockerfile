# מתמלל קשר המגדל – faster-whisper על מעבד (ARM/x86), בלי GPU
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir faster-whisper==1.1.1 numpy==2.2.6
RUN useradd -u 1000 -m asr
WORKDIR /app
COPY asr.py /app/asr.py
USER asr
ENV PYTHONUNBUFFERED=1 HF_HOME=/tmp/hf
CMD ["python", "/app/asr.py"]
