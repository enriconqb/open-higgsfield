# Local Flow trial runs Chrome on the developer PC

The production **Flow path** still drives **Google Flow** in a browser on the Vicend server. The first trial is on `localhost:3000`, so that trial uses Chrome on the same Windows PC, one profile, with Google login embedded in the Vicend page. Local generate stays unbuilt until that login spike succeeds. If the embed fails, Vicend shows the error and stops.

## Amendment, 2026-12-29

Google refused sign-in inside the embed ("This browser or app may not be secure"). The embed is headless Edge driven over remote debugging, and Google blocks sign-in in browsers that software controls. Sign-in now happens in a normal Edge window with no debugger, which the user opens with a button on the Connect view. The embed is gone. After the user closes the window, Vicend opens the same profile with Playwright and headless Edge, and shows Connected only when Flow is signed in. Vicend does not disguise that browser.

Each Vicend user has their own profile in `.flow-profiles/<user id>/`. Disconnect and Vicend account deletion delete it.

## Considered Options

- Wait for the server spike before any local trial: matches production sooner, but blocks the localhost studio the user asked to prove first.
- Desktop Chrome window on the developer PC: easier if Google blocks embed, but the locked local Connect view is inside Vicend.

## Consequences

A passing local spike does not prove server login. Production still needs the server spike before the Flow browser moves off the developer PC.
