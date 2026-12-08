FROM python:3.11-slim

WORKDIR /app
COPY app.py /app/app.py
COPY static /app/static

ENV VANYABILL_HOST=0.0.0.0
ENV VANYABILL_PORT=8080
ENV VANYABILL_DATA_DIR=/app/data

EXPOSE 8080
VOLUME ["/app/data"]

CMD ["python3", "app.py"]
