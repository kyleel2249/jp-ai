FROM mcr.microsoft.com/playwright/python:v1.52.0-noble
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py .
RUN useradd --create-home --uid 10002 browser && chown -R browser:browser /app
USER browser
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8081
EXPOSE 8081
CMD ["uvicorn","app:app","--host","0.0.0.0","--port","8081","--workers","1"]
