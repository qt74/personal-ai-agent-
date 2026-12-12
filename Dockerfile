FROM python:3.12-slim
WORKDIR /app
COPY app.py ./
COPY static ./static
ENV HOST=0.0.0.0 PORT=8787 DB_PATH=/data/personal_ai_os.db BACKUP_DIR=/data/backups
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 8787
CMD ["python3", "app.py"]
