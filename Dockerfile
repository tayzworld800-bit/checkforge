FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py .
COPY www ./www
ENV SERVE_WEB=1 DATA_DIR=/data PORT=8000 AUTH_MODE=required
EXPOSE 8000
CMD ["python", "server.py"]
