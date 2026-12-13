@echo off
rem Bouwt de (versleutelde) sitegegevens uit Routes_Backup en publiceert ze optioneel.
cd /d "%~dp0"
python -m pip install -q -r requirements.txt || goto :err
python tools\build_data.py --backup "..\Routes_Backup" || goto :err
echo.
set /p PUB="Nu publiceren naar GitHub? (j/n) "
if /i "%PUB%"=="j" (
  git add site config tools && git commit -m "Nieuwe ritten" && git push
)
echo Klaar.
pause
exit /b 0
:err
echo Er ging iets mis.
pause
exit /b 1
