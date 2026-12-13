@echo off
rem Site lokaal bekijken op http://localhost:8765  (beheer: http://localhost:8765/beheer/)
rem Sluit dit venster om te stoppen.
cd /d "%~dp0"
python -m pip install -q -r requirements.txt
start "" http://localhost:8765/
python tools\manage_server.py
pause
