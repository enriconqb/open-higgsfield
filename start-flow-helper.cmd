@echo off
cd /d "%~dp0"
echo Starting Vicend Flow helper on http://127.0.0.1:17321
echo Keep this window open while you use Connect Google Flow.
call pnpm flow:helper
