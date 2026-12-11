"""Configuración de gunicorn para Agua en tu Casa (Render Free: 512 MB de RAM)."""

import os

# Render define PORT; en local se usa 8000.
bind = f"0.0.0.0:{os.environ.get('PORT', '8000')}"
# 2 procesos x 4 hilos alcanzan para la demo y caben en la RAM del plan free.
workers = 2
threads = 4
worker_class = "gthread"
timeout = 60  # Gemini puede tardar unos segundos en responder
# preload_app: app.py se importa una sola vez en el proceso maestro, así
# init_db_if_requested() (INIT_DB_ON_START=1) corre una vez y no en los 2 workers
# a la vez.
preload_app = True
# El socket de control de gunicorn escribe en HOME y no se usa
# (el usuario "app" no tiene HOME).
control_socket_disable = True
