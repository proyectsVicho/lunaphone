@echo off
chcp 65001 >nul
title Instalador LunaPhone
set "DEST=%USERPROFILE%\lunaphone"
set "SRC=%TEMP%\lunaphone-src"

echo.
echo == Revisando Node.js
where node >nul 2>&1
if errorlevel 1 (
  echo    No encontre Node.js. Instalalo desde https://nodejs.org ^(version LTS^) y vuelve a ejecutar esto.
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node -v') do echo    OK  Node.js %%v

echo.
if exist "%~dp0server.js" if exist "%~dp0..\docs\index.html" (
  echo == Usando los archivos de esta carpeta ^(sin descargar^)
  set "ORIGEN=%~dp0.."
  goto copiar
)
echo == Descargando la tienda desde GitHub
curl -4 -fL --connect-timeout 20 --max-time 120 -o "%TEMP%\lunaphone.zip" https://github.com/proyectsVicho/lunaphone/archive/refs/heads/main.zip
if errorlevel 1 (
  echo    No se pudo descargar desde GitHub. Descarga el ZIP desde el navegador y ejecuta instalar.cmd desde esa carpeta.
  pause
  exit /b 1
)
if exist "%SRC%" rmdir /s /q "%SRC%"
mkdir "%SRC%"
tar -xf "%TEMP%\lunaphone.zip" -C "%SRC%"
set "ORIGEN=%SRC%\lunaphone-main"
:copiar
robocopy "%ORIGEN%\docs" "%DEST%\docs" /E /NFL /NDL /NJH /NJS /NP >nul
robocopy "%ORIGEN%\server" "%DEST%\server" /E /XD datos /NFL /NDL /NJH /NJS /NP >nul
echo    OK  Copiado en %DEST%  (tus datos en server\datos no se tocan)

cd /d "%DEST%\server"
node server.js --instalar
pause
