# Studio generation

Models a person can pick in the studio, and the controls that belong to each one.

## Language

**Surface**:
Image, video, or audio: the kind of result a model produces.
_Avoid_: modality, type, plane

**Tuned entry**:
A model the studio knows by name, with its own controls for one OpenRouter slug.
_Avoid_: entri khusus, manual model, hardcoded model

**Default entry**:
An OpenRouter model with no **tuned entry**, shown with the shared controls for its **surface**.
_Avoid_: entri default, unspecified model, extra, fallback

**Model roster**:
The shared daily list of OpenRouter models the studio offers in the picker.
_Avoid_: snapshot, catalog file, model cache

**Google Flow**:
Google's web app where a person generates images and videos with their Google account.
_Avoid_: Flow API, Google Labs API, vSAN

**Flow credits**:
The credit balance on a Google account that **Google Flow** spends per generation.
_Avoid_: Vicend credits, team credits, OpenRouter cost, API credits

**Flow path**:
A generate that spends **Flow credits** by operating that person's own **Google Flow** session.
_Avoid_: Google API path, proxy, hidden browser

**Flow helper**:
The program on a person's Windows PC that holds their **Google Flow** session when Vicend itself runs on another machine.
_Avoid_: local agent, desktop app, Chrome extension

**OpenRouter path**:
A generate that uses the saved platform key, as the studio does today.
_Avoid_: default generate, API generate

**API token**:
A Vicend secret a person mints so a machine client can generate without a studio login.
_Avoid_: API key, platform key, password

**MCP**:
The Vicend tool server at `/mcp`. A client that speaks MCP sends an **API token** and can list models, start a generate on the **OpenRouter path** or the **Flow path**, and read the job.
_Avoid_: plugin, Claude connector, remote studio

**Connect Google Flow**:
Linking a Vicend user's own Google account so the studio can operate that **Google Flow** session. On a Windows PC that is not the Vicend server, the **Flow helper** holds that session.
_Avoid_: Login with Google, Google OAuth login

**Attachment**:
A still image, clip, or sound a person adds beside the prompt to guide a result.
_Avoid_: asset, ingredient, input file

**Frames**:
**Attachments** that fix how a video begins and, optionally, how it ends: one start frame and one end frame.
_Avoid_: first image, last image, keyframes

**References**:
**Attachments** that show what should appear in the result, without fixing any moment of it.
_Avoid_: ingredients, style images, sample images

**Attachment mode**:
The choice between **Frames** and **References** for one video, where a model accepts only one of them at a time.
_Avoid_: input type, tab, video mode
