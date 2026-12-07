FROM python:3.14-alpine

ENV PYTHONDONTWRITEBYTECODE=1
WORKDIR /app

COPY model_check/requirements.txt model_check/
RUN python -m pip install --no-cache-dir -r model_check/requirements.txt

COPY model_check/*.py model_check/
COPY web-app/source/ web-app/source/

USER 65534:65534
EXPOSE 8765
STOPSIGNAL SIGINT
CMD ["python", "web-app/source/server.py", "--host", "0.0.0.0"]
