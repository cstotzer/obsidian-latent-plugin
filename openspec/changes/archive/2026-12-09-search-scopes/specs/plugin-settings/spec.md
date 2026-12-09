## MODIFIED Requirements

### Requirement: The settings tab has one group per capability, in a fixed order
The settings tab SHALL show the settings in one group per capability, each under a heading, in a fixed order that does not depend on load order. Each setting SHALL appear in the group of the capability that owns it. Every setting SHALL be found by Obsidian's settings search. Today the tab has five groups, in this order: "Embedding model" (embedding-model), "Index scope" (index-scope), "Index" (vault-index), "Search scopes" (retrieval) and "Diagnostics" (diagnostics-logging).

#### Scenario: Open the settings tab on desktop
- **WHEN** the user opens Latent's settings tab on desktop
- **THEN** it shows the group "Embedding model" with the model's status, its buttons and the settings "Hugging Face endpoint" and "Runtime file endpoint", followed by the group "Index scope" with "Use Obsidian's excluded files", "Include rules", "Exclude rules", the in-scope count, "Indexed properties" and "Returnable properties", followed by the group "Index" with the index's status and "Build index", followed by the group "Search scopes" with one row per scope and "Add scope", followed by the group "Diagnostics" with "Log level", "Log-file path" and "Open log folder"

#### Scenario: Find a setting through the search
- **WHEN** the user types "Log level", "endpoint", "Exclude rules" or "Add scope" into Obsidian's settings search
- **THEN** the results include Latent's matching settings, and choosing one shows the setting in Latent's tab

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

#### Scenario: Search scopes buttons
- **WHEN** the user opens the "Search scopes" group
- **THEN** "Add scope" uses the default style, each scope's "Delete" the warning style with a confirmation dialog whose confirm button also uses the warning style, and no button in the group uses the call-to-action style
