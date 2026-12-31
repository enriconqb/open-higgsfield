# Flow path drives the user's Google Flow session

Vicend needs to spend **Flow credits** on the user's own Google account. Google Flow has no official public API, and Gemini API or Vertex AI bill a Cloud project instead of those credits. We chose a **Flow path** that operates the user's signed-in **Google Flow** session in a browser, after a visible **Connect Google Flow** login. Where that browser runs is recorded in ADR-0003.

## Considered Options

- Official Veo and image APIs: supported by Google, but they do not spend **Flow credits**.
- Private Flow endpoints: undocumented, brittle, and closer to reverse engineering.
- Browser on the user's computer: first set aside because the web studio had no local agent. ADR-0003 later chose that location for the Ubuntu host.

## Consequences

Google may refuse login from the server or change Flow without notice. A failed server login is shown to the user; Vicend does not silently switch path. **Connect Google Flow** stays a studio action. An **API token** may list and run that owner's connected Flow models; the token cannot open the Google login.

The localhost trial is a separate step, recorded in ADR-0002. It does not change this production choice.
