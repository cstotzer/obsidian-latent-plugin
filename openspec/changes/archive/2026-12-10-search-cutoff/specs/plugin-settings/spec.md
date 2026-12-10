## MODIFIED Requirements

### Requirement: The settings tab has one group per capability, in a fixed order
The settings tab SHALL show the settings in one group per capability, each under a heading, in a fixed order that does not depend on load order. Each setting SHALL appear in the group of the capability that owns it. Every setting SHALL be found by Obsidian's settings search. Today the tab has six groups, in this order: "Embedding model" (embedding-model), "Index scope" (index-scope), "Index" (vault-index), "Search" (retrieval), "Search scopes" (retrieval) and "Diagnostics" (diagnostics-logging).

#### Scenario: Open the settings tab on desktop
- **WHEN** the user opens Latent's settings tab on desktop
- **THEN** it shows the group "Embedding model" with the model's status, its buttons and the settings "Hugging Face endpoint" and "Runtime file endpoint", followed by the group "Index scope" with "Use Obsidian's excluded files", "Include rules", "Exclude rules", the in-scope count, "Indexed properties" and "Returnable properties", followed by the group "Index" with the index's status and "Build index", followed by the group "Search" with "Result cutoff", followed by the group "Search scopes" with one row per scope and "Add scope", followed by the group "Diagnostics" with "Log level", "Log-file path" and "Open log folder"

#### Scenario: Find a setting through the search
- **WHEN** the user types "Log level", "endpoint", "Exclude rules", "Result cutoff" or "Add scope" into Obsidian's settings search
- **THEN** the results include Latent's matching settings, and choosing one shows the setting in Latent's tab
