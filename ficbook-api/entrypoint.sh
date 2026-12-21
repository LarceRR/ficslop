#!/bin/sh
set -eu

export DISPLAY="${DISPLAY:-:99}"

API_PID=""
XVFB_PID=""
OPENBOX_PID=""
VNC_PID=""
WEBSOCKIFY_PID=""

cleanup() {
    trap - EXIT INT TERM
    echo "[SHUTDOWN] Stopping Ficbook API and GUI..."

    # Give Node.js time to close the HTTP server and Chrome profile cleanly.
    if [ -n "$API_PID" ] && kill -0 "$API_PID" 2>/dev/null; then
        echo "[SHUTDOWN] Sending SIGTERM to API (PID=$API_PID)..."
        kill -TERM "$API_PID" 2>/dev/null || true
        wait "$API_PID" 2>/dev/null || true
    fi

    for pid in "$WEBSOCKIFY_PID" "$VNC_PID" "$OPENBOX_PID" "$XVFB_PID"; do
        if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
            kill -TERM "$pid" 2>/dev/null || true
        fi
    done

    for pid in "$WEBSOCKIFY_PID" "$VNC_PID" "$OPENBOX_PID" "$XVFB_PID"; do
        if [ -n "$pid" ]; then
            wait "$pid" 2>/dev/null || true
        fi
    done

    echo "[SHUTDOWN] Ficbook API and GUI stopped."
}

trap cleanup EXIT
trap 'exit 0' INT TERM

echo "[GUI] Starting Xvfb..."

Xvfb "$DISPLAY" \
    -screen 0 1440x900x24 \
    -ac +extension RANDR \
    -nolisten tcp \
    >/tmp/xvfb.log 2>&1 &

XVFB_PID=$!

attempt=0

until xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; do
    attempt=$((attempt + 1))

    if [ "$attempt" -ge 20 ]; then
        echo "[ERROR] Xvfb failed to start"
        cat /tmp/xvfb.log
        exit 1
    fi

    sleep 0.5
done

echo "[GUI] Xvfb ready: $DISPLAY"

echo "[GUI] Starting Openbox..."

openbox >/tmp/openbox.log 2>&1 &
OPENBOX_PID=$!

echo "[VNC] Preparing authentication..."

PASSWORD_FILE="/run/secrets/ficbook_vnc_password"

if [ ! -r "$PASSWORD_FILE" ]; then
    echo "[ERROR] VNC password secret not found: $PASSWORD_FILE"
    exit 1
fi

VNC_PASSWORD="$(tr -d '\r\n' < "$PASSWORD_FILE")"

if [ "${#VNC_PASSWORD}" -lt 8 ]; then
    echo "[ERROR] VNC password must contain at least 8 characters"
    exit 1
fi

mkdir -p /tmp/vnc
chmod 700 /tmp/vnc

x11vnc -storepasswd "$VNC_PASSWORD" /tmp/vnc/password >/dev/null

unset VNC_PASSWORD

chmod 600 /tmp/vnc/password

echo "[VNC] Starting x11vnc..."

x11vnc \
    -display "$DISPLAY" \
    -forever \
    -shared \
    -rfbauth /tmp/vnc/password \
    -rfbport 5900 \
    -listen 127.0.0.1 \
    -quiet \
    >/tmp/x11vnc.log 2>&1 &

VNC_PID=$!

sleep 1

if ! kill -0 "$VNC_PID" 2>/dev/null; then
    echo "[ERROR] x11vnc failed"
    cat /tmp/x11vnc.log
    exit 1
fi

echo "[NOVNC] Starting WebSocket proxy..."

websockify \
    --web=/usr/share/novnc \
    0.0.0.0:6080 \
    127.0.0.1:5900 \
    >/tmp/websockify.log 2>&1 &

WEBSOCKIFY_PID=$!

sleep 1

if ! kill -0 "$WEBSOCKIFY_PID" 2>/dev/null; then
    echo "[ERROR] websockify failed"
    cat /tmp/websockify.log
    exit 1
fi

echo "[NOVNC] Available on port 6080"
echo "[API] Starting Ficbook API..."

# Track Node directly so the shell can forward container shutdown signals.
node src/server.js &
API_PID=$!

echo "[API] Ficbook API process started (PID=$API_PID)."

wait "$API_PID"