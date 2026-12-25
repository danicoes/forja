#!/bin/bash
# Abre Forja en el navegador sirviéndola desde esta carpeta (necesita Python 3, incluido en macOS).
cd "$(dirname "$0")"
PORT=8765
echo "Forja en http://localhost:$PORT  (cierra esta ventana para detenerla)"
( sleep 1; open "http://localhost:$PORT" ) &
python3 -m http.server "$PORT" --bind 127.0.0.1
