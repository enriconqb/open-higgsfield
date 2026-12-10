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
