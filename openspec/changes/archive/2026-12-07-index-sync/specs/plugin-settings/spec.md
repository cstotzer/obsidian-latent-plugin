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
- **THEN** "Build index" uses the call-to-action style, "Pause", "Resume" and "Cancel" the default style, and "Delete index on this device" the warning style with a confirmation dialog whose confirm button also uses the warning style

## ADDED Requirements

### Requirement: Per-device settings stay on the device
A setting that applies to one device SHALL be kept in Obsidian's vault-specific local storage on that device, never in the plugin's data file, so syncing the vault does not carry it. Its change SHALL be kept at once and SHALL still be set after a restart. It SHALL NOT raise the settings version and SHALL need no migration. Today the one such setting is "Index on this device" (vault-index).

#### Scenario: A per-device setting is changed
- **WHEN** the user switches "Index on this device" off and restarts Obsidian
- **THEN** it is still off, and the plugin's data file was not written and holds no value for it

#### Scenario: Two devices
- **GIVEN** a vault synced between a laptop and a phone
- **WHEN** "Index on this device" is on on the laptop and off on the phone
- **THEN** each device keeps its own value after every sync
