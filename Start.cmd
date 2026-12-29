@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 落日骰馆 · 联机大厅（请保持本窗口开启）

if not exist "phone\Lan.py" goto :try_node

where python >nul 2>nul
if not errorlevel 1 (
  echo [落日骰馆] 正在启动局域网联机大厅...
  echo 浏览器会自动打开；手机请使用窗口里显示的 Wi-Fi 地址。
  echo 关闭本窗口或按 Ctrl+C 即可停止大厅。
  python phone\Lan.py
  goto :ended
)

where py >nul 2>nul
if not errorlevel 1 (
  echo [落日骰馆] 正在启动局域网联机大厅...
  echo 浏览器会自动打开；手机请使用窗口里显示的 Wi-Fi 地址。
  echo 关闭本窗口或按 Ctrl+C 即可停止大厅。
  py -3 phone\Lan.py
  goto :ended
)

:try_node
where node >nul 2>nul
if not errorlevel 1 (
  if not exist "phone\Lan.py" (
    echo [落日骰馆] 首次运行，正在生成局域网与离线文件...
    node tools\standalone.mjs
  )
  echo [落日骰馆] 正在启动在线大厅...
  echo 请用浏览器打开下方显示的本机地址，手机使用局域网地址。
  echo 关闭本窗口或按 Ctrl+C 即可停止大厅。
  node index.js
  goto :ended
)

echo 未检测到 Python 或 Node.js。
echo 请先安装 Python 3.9 或更新版本，或者 Node.js 20 或更新版本。

:ended
echo.
echo 大厅已停止。按任意键关闭窗口...
pause >nul
