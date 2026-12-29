@echo off
cd /d "%~dp0"
title BMS Happy Newyear - port 3511
if not exist node_modules call npm install --omit=dev
start "" http://localhost:3511
node server\index.js
pause
