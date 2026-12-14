@echo off
pushd "%~dp0"
python -X utf8 dev_preview.py %*
set "preview_exit=%ERRORLEVEL%"
popd
exit /b %preview_exit%
