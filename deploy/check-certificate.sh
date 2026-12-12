#!/bin/sh
set -eu
# The original key stays in Caddy's private directory. Only the Nginx master reads it.
host=${CAMPUS_PUBLIC_ORIGIN#https://}
ip=${host%:8001}
openssl x509 -in "$CAMPUS_CERT" -noout -checkend 0 >/dev/null
openssl x509 -in "$CAMPUS_CERT" -noout -checkip "$ip" | grep -q 'does match'
stored=$(openssl x509 -in "$CAMPUS_CERT" -noout -fingerprint -sha256)
active_cert() {
    timeout 6 openssl s_client -connect 127.0.0.1:8001 </dev/null 2>/dev/null |
        openssl x509 -noout -fingerprint -sha256
}
if [ "$stored" != "$(active_cert)" ]; then
    /usr/sbin/nginx -t
    systemctl reload nginx
    sleep 1
    test "$stored" = "$(active_cert)"
fi
