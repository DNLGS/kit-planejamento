@if exist "%~dp0..\..\servidor.on" "%SystemRoot%\System32\curl.exe" -q -m %2 -K "%~dp0..\..\curl-hook.cfg" && exit /b 0
@node "%~dp0hook.mjs" %1
