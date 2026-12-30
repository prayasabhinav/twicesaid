FROM node:24-alpine
WORKDIR /app
COPY server.mjs mail.mjs client.mjs words.mjs page.mjs ./
COPY public ./public
COPY vendor ./vendor
COPY images/share.png ./images/
# The database is the whole of what is stored. Keep /data on a persistent volume.
ENV HOST=0.0.0.0 PORT=80 CHAT_DB=/data/twicesaid.db
# Set CHAT_URL to the public https address, so the first person's link is printed with it.
VOLUME /data
# Docker asks whether the server still answers, and says so in its list of containers if it does not.
HEALTHCHECK --interval=10s --timeout=5s CMD wget -q -O /dev/null http://127.0.0.1:80/
# It starts as root only to give /data to the user "node", also where an earlier version left it to root. The server itself runs as "node".
CMD ["sh", "-c", "chown -R node:node /data && exec su node -s /bin/sh -c 'exec node server.mjs'"]
