# מתמלל קשר המגדל – faster-whisper על מעבד (ARM/x86), בלי GPU
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir faster-whisper==1.1.1 numpy==2.2.6 requests==2.32.3 "huggingface_hub>=0.25,<1"
RUN useradd -u 1000 -m asr
WORKDIR /app
COPY asr.py /app/asr.py
USER asr
ENV PYTHONUNBUFFERED=1 HF_HOME=/tmp/hf
# תקין = הגיע שמע מהממסר בדקה האחרונה (start-period: טעינת המודל בפעם הראשונה)
HEALTHCHECK --interval=60s --timeout=5s --start-period=600s CMD python -c "import os,sys,time; sys.exit(0 if time.time()-os.path.getmtime('/tmp/asr-alive')<120 else 1)"
CMD ["python", "/app/asr.py"]
