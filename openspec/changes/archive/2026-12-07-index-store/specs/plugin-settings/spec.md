# Spec Delta: plugin-settings

## MODIFIED Requirements

### Requirement: Buttons in the settings tab follow one style rule
In the settings tab, at most one button per group SHALL use the call-to-action style, and only for the button that applies changes. Buttons that delete or discard something SHALL use the warning style and SHALL ask for confirmation in a dialog whose confirm button also uses the warning style. Every other button SHALL use the default style.

#### Scenario: Diagnostics buttons
- **WHEN** the user opens the "Diagnostics" group
- **THEN** "Open log folder" (desktop) and "Copy log" (mobile) use the default style, and no button in the group uses the call-to-action or warning style

#### Scenario: Embedding model buttons
- **WHEN** the user opens the "Embedding model" group
- **THEN** "Download" uses the call-to-action style, "Import files…" and "Cancel" the default style, and "Remove" the warning style with a confirmation dialog whose confirm button also uses the warning style

#### Scenario: Index buttons
- **WHEN** the user opens the "Index" group
- **THEN** "Build index" uses the call-to-action style, "Cancel" the default style, and "Delete index on this device" the warning style with a confirmation dialog whose confirm button also uses the warning style
