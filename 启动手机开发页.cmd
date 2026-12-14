@echo off
pushd "%~dp0"
python dev_preview.py
set "preview_exit=%ERRORLEVEL%"
popd
exit /b %preview_exit%
