# Reporting a security problem

Write to <brian@meteoric.com>. Please don't open a public issue for a security problem until a fix is out.

Say which package and version you used, what you did, what happened, and what you expected. A small page or script
that shows the problem is the most useful thing to send.

Tapeplot draws the data your app gives it and runs in your app's page. Of most interest are ways a document your app
might accept from someone else (a trade story, a shared story, a drawing document) could run script, reach the network,
or get past the checks its parser makes. [Sharing and blind play](docs/sharing.md) describes what those checks do and
do not prove.

Only the latest release receives security fixes.
