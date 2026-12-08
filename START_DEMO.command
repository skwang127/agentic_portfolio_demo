#!/bin/bash
cd "$(dirname "$0")" || exit 1
echo "Starting Northstar interactive portfolio investigation..."
python3 server.py
