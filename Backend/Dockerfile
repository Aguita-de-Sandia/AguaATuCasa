# Agua en tu Casa - imagen de producción de la API Flask.
# Contexto de build = esta carpeta (Backend/):  docker build -t agua-en-tu-casa-api .
# En Render se usa con Root Directory = Backend (ver DEPLOY.md, sección d).
FROM python:3.12-slim

WORKDIR /app

# Primero solo requirements.txt: así la capa de dependencias se cachea
# mientras no cambien las librerías.
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

# Usuario sin privilegios: el proceso no corre como root.
RUN useradd --system --no-create-home app
USER app

# Render define PORT; en local es 8000 (ver gunicorn.conf.py).
EXPOSE 8000

# Con INIT_DB_ON_START=1 el esquema se aplica al importar app.py (ver DEPLOY.md).
CMD ["gunicorn", "-c", "gunicorn.conf.py", "app:app"]
