# Changes, 30 December 2026

A record of what was changed after a review of version 0.5.4, for whoever picks this code up next. The files touched are `server.mjs`, `connector.mjs`, `Dockerfile` and `README.md`. Nothing else changed, and no version number was bumped.

## 1. The connector tells the truth about its version

`connector.mjs` answered any AI that connected with a fixed `0.2`, long out of date. It now reads the version from `package.json`, so the number an AI sees and the number in the package can never drift apart again.

## 2. The Docker image no longer runs as root

The Dockerfile now runs the server as the small `node` user the image already carries, so a break in the server is not root. An unprivileged program may not bind the port 80, so the server listens on 8080 inside the container. The `docker run` line in the README changed from `-p 8811:80` to `-p 8811:8080`. A `HEALTHCHECK` was added: Docker asks every half minute whether the server still answers, and marks the container unhealthy if not.

## 3. The claim about erasure now matches what the platform guarantees

SQLite's `secure_delete` does not apply to the log file (WAL) that sits beside the database, so "what is deleted is written over" was stronger than the truth. The comments in `server.mjs` (`openDb` and `wipe`) now say what actually happens: deleted pages are written over in the database file, the log is emptied by `wipe()`, and a reader of the whole disk could still find copies in space the files no longer use. This is not forensic erasure. The README never made the stronger claim, so it did not change here.

## 4. The README says where the proxy header can be trusted

The server decides whether a connection is https — and marks the sign-in cookie `Secure` only on one — from the `X-Forwarded-Proto` header. A sentence was added under *Run your own server*: the web server in front must set that header truthfully, and a visitor who can reach the server directly decides it themselves.

## 5. The server says plainly when Node is too old

The server uses the SQLite database that ships inside Node, from 22.5 on. On an older Node it used to die with a bare module error. It now prints one sentence — the server needs Node 22.5 or later, the connector alone works on Node 20 — and stops.

## 6. A stranger cannot flood the server with questions

A connection that makes more than 60 requests in 10 seconds without a sign-in key is refused with *Too many questions at once*, until the window passes. Signed-in visitors are not counted, so the panel, the page and the connector are untouched. The count lives on the connection and is gone when it closes; no address is kept, in keeping with the rest of the server.

## What was checked

- `node --test test.mjs locks.test.mjs public.test.mjs recovery.test.mjs proof.test.mjs`: 67 pass, 0 fail, 11 skipped (Playwright is not installed on the machine this was done on).
- The connector was asked its version over standard input and answered `0.5.4`, the package's version.
- The flood limit was tried on a live server: asks without a key were refused after the sixtieth on one connection; asks with a key present were never refused for speed.
- The Dockerfile was **not** built or run: Docker was not available on that machine. The health check and the port change need one run before they are known good.
- The too-old-Node message was **not** run: no older Node is installed. The test suite covers the normal path.
- The panel's own tests (`claude plugin test panel`) were not run; no panel file changed.
