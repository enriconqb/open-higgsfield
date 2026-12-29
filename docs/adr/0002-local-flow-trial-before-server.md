# Local Flow trial runs Chrome on the developer PC

The production **Flow path** still drives **Google Flow** in a browser on the Vicend server. The first trial is on `localhost:3000`, so that trial uses Chrome on the same Windows PC, one profile, with Google login embedded in the Vicend page. Local generate stays unbuilt until that login spike succeeds. If the embed fails, Vicend shows the error and stops.

## Considered Options

- Wait for the server spike before any local trial: matches production sooner, but blocks the localhost studio the user asked to prove first.
- Desktop Chrome window on the developer PC: easier if Google blocks embed, but the locked local Connect view is inside Vicend.

## Consequences

A passing local spike does not prove server login. Production still needs the server spike before the Flow browser moves off the developer PC.
