@echo off
rem Beheerpagina: ritten verwijderen/toevoegen/hernoemen, herberekenen en publiceren.
rem Draait alleen op deze pc (http://localhost:8765/beheer/). Sluit dit venster om te stoppen.
cd /d "%~dp0"
python -m pip install -q -r requirements.txt
start "" http://localhost:8765/beheer/
python tools\manage_server.py
pause
