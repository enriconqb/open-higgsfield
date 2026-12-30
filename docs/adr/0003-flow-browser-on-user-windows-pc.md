# Flow browser runs on the user's Windows PC

The production host is Ubuntu, so the Vicend server cannot open the Edge window that **Connect Google Flow** used on the developer PC. We now keep the **Flow path** browser on the person's own Windows PC: a **Flow helper** opens a dedicated Edge or Chrome window for login, holds the Google session, and runs generate there. The Ubuntu server keeps the studio, the job row, and the gallery. The PC must stay on while a Flow run is in progress. Mac support comes later. A phone still shows Connect and then a clear error.

## Considered Options

- Browser on the Vicend server, as ADR-0001 first chose: the Ubuntu host has no Windows Edge path, and a window on the server is invisible to the person using the studio.
- Login on the person's PC, then copy the Google session to the server: a website cannot read that session out of the person's browser, and moving it still needs a program on the PC.
- Drive the person's everyday browser profile: mixes Vicend with the browser they already use.

## Consequences

ADR-0001 still holds that Vicend operates the person's own **Google Flow** session and does not switch path in silence. The browser location in that record is replaced by this one. Localhost on the Windows developer PC can still open the browser in-process, because that server and the person share one machine.
