@echo off
if not exist "%~dp0node_modules\electron" (
  pushd "%~dp0"
  call npm install
  popd
)
call "%~dp0node_modules\.bin\electron.cmd" "%~dp0." %*
