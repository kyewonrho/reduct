# From the site root: docker build -f tests/drawing/Dockerfile -t reduct-drawing .
# docker run --rm --read-only --tmpfs /tmp:size=64m --memory=2g -p 127.0.0.1:8038:8038 reduct-drawing
FROM python:3.12-slim-bookworm
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libx11-6 libxrender1 libxext6 libgomp1 libglib2.0-0 libsm6 libfontconfig1 && rm -rf /var/lib/apt/lists/*
COPY api/drawing/requirements.txt /app/api/drawing/requirements.txt
RUN pip install --no-cache-dir --only-binary=:all: -r api/drawing/requirements.txt && python -c "import OCP"
COPY lib/drawing/*.py /app/lib/drawing/
COPY api/drawing/analyze.py /app/api/drawing/
COPY tests/drawing/serve.py /app/tests/drawing/
COPY drawing.html /app/
COPY drawing/ /app/drawing/
COPY quotes/ /app/quotes/
USER 65534:65534
EXPOSE 8038
CMD ["python", "-B", "tests/drawing/serve.py", "--host", "0.0.0.0"]
