# plugin-settings Specification

## Purpose

Stores Latent's settings in the plugin data file, applies defaults and validation, keeps saved data intact across saves, restarts, upgrades and downgrades, and lays out the settings tab with one group per capability.

## Requirements

### Requirement: Settings start from their defaults
When the saved data is missing, empty or not an object, the plugin SHALL use the default of every setting, as each owning capability defines it. Loading SHALL NOT write the data file.

#### Scenario: First start
- **GIVEN** Latent has never saved data in this vault
- **WHEN** the plugin loads
- **THEN** "Log level" is info and, on desktop, "Log-file path" is empty
- **AND** no data file is created until the user changes a setting

#### Scenario: Saved data that is not an object
- **GIVEN** the saved data is a JSON text such as `"hello"`
- **WHEN** the plugin loads
- **THEN** every setting has its default value and the plugin loads normally

### Requirement: An invalid saved setting falls back on its own
When the plugin loads, a saved setting whose value is not one of its allowed values SHALL be replaced by its default, while every other setting keeps its saved value. In a saved list setting, each malformed entry SHALL be dropped and the valid entries kept. The saved data itself SHALL stay unchanged until the next save.

#### Scenario: Invalid log level next to a valid path
- **GIVEN** on desktop the saved data has `logLevel` set to `"verbose"` and `logFilePath` set to an absolute path
- **WHEN** the plugin loads
- **THEN** "Log level" is info and "Log-file path" keeps the saved path

#### Scenario: One malformed entry in a list
- **GIVEN** a saved list setting holds two valid entries and one entry that lacks a required field
- **WHEN** the plugin loads
- **THEN** the two valid entries are loaded, in their order, and the malformed entry is not

### Requirement: Setting changes are saved as they are made
Each change to a setting in the settings tab SHALL be saved right away, without a separate save step, and SHALL still be set after Obsidian restarts. Parts of the plugin that use a setting SHALL get the new value without a restart.

#### Scenario: Change the log level and restart
- **WHEN** the user picks debug for "Log level" and then restarts Obsidian
- **THEN** "Log level" is still debug, without the user having pressed any save button

#### Scenario: Type into a text setting
- **GIVEN** the plugin runs on desktop
- **WHEN** the user types a path into "Log-file path"
- **THEN** the saved data holds the typed text after each change

### Requirement: Overlapping saves are all kept
When a save starts while another save is still running, the plugin SHALL apply both, in the order they were started, so neither change is lost.

#### Scenario: Two settings changed in quick succession
- **WHEN** two settings owned by different capabilities are changed and both saves start before the first has finished
- **THEN** the saved data holds both new values

### Requirement: Saved data carries a settings version
The plugin SHALL store `settingsVersion` (a whole number; this version of Latent writes 1) with every save. Saved data without `settingsVersion`, or with a value that is not a whole number of 1 or more, SHALL count as version 1. A new setting that has a default SHALL NOT raise the version.

#### Scenario: The first save adds the version
- **GIVEN** the saved data has `logLevel` warn and no `settingsVersion`
- **WHEN** the user changes "Log level" to error
- **THEN** the saved data holds `settingsVersion` 1 and `logLevel` error

#### Scenario: A new setting keeps the version
- **GIVEN** the saved data has `settingsVersion` 1 and was saved by a Latent version that did not know `logFilePath`
- **WHEN** the plugin loads on desktop and the user changes "Log-file path"
- **THEN** the saved data holds `settingsVersion` 1, the new path and every other setting as before

### Requirement: Older saved data is migrated when it loads
When a later version of Latent renames, moves or removes a stored setting, it SHALL raise the settings version and migrate older saved data step by step, in memory, when it loads. The data file SHALL only be written by the next save, which writes the migrated data at the current version. This version of Latent has no migration step.

#### Scenario: Data at the current version
- **GIVEN** the saved data has `settingsVersion` 1
- **WHEN** the plugin loads
- **THEN** every setting has its saved value and the data file has not been written

### Requirement: Saved data the plugin does not know is kept
When the plugin saves, it SHALL keep every key in the saved data that it does not use, at the top level and inside saved objects and list entries. A plugin downgrade, or another tool that adds keys, SHALL lose nothing.

#### Scenario: Unknown top-level key
- **GIVEN** the saved data holds a key `futureOption` that this version of Latent does not know
- **WHEN** the user changes "Log level"
- **THEN** the saved data still holds `futureOption` with its value

#### Scenario: Unknown key in a list entry
- **GIVEN** a saved list setting has an entry with a key this version of Latent does not know
- **WHEN** the user changes another setting
- **THEN** that entry still holds the unknown key with its value

### Requirement: Data from a newer plugin version is not overwritten
When the saved `settingsVersion` is higher than the version this plugin writes, the plugin SHALL load every setting it can read, use the default for the rest, and SHALL NOT write the data file for the rest of the session; changes still apply until Obsidian restarts. It SHALL show one notice that says so, and the settings tab SHALL say so at its top.

#### Scenario: Newer data synced from another device
- **GIVEN** a phone receives through sync a data file with `settingsVersion` 2 and `logLevel` debug
- **WHEN** Latent loads on the phone
- **THEN** "Log level" is debug
- **AND** a notice says that the settings were saved by a newer version of Latent and changes will not be saved
- **AND** the settings tab shows the same message above its groups

#### Scenario: Change a setting after loading newer data
- **GIVEN** the plugin loaded saved data with `settingsVersion` 2
- **WHEN** the user changes "Log level" to error
- **THEN** the plugin logs at level error from then on in this session
- **AND** the data file is unchanged

#### Scenario: Newer data arrives during the session
- **GIVEN** the plugin loaded data with `settingsVersion` 1, and sync then replaced the data file with one at `settingsVersion` 2
- **WHEN** the user changes a setting
- **THEN** the data file is unchanged, and the notice and the message in the tab appear

### Requirement: Saved data that cannot be read is not overwritten
When the data file cannot be read, for example because it is not valid JSON, the plugin SHALL load with the default of every setting, SHALL NOT write the data file for the rest of the session, and SHALL show one notice that the settings could not be read and changes will not be saved. The settings tab SHALL say so at its top.

#### Scenario: Data file that is not valid JSON
- **GIVEN** the data file holds text that is not valid JSON
- **WHEN** the plugin loads
- **THEN** every setting has its default value and the plugin loads normally
- **AND** a notice says the settings could not be read and changes will not be saved
- **AND** the data file is unchanged after the user changes a setting

### Requirement: The settings tab has one group per capability, in a fixed order
The settings tab SHALL show the settings in one group per capability, each under a heading, in a fixed order that does not depend on load order. Each setting SHALL appear in the group of the capability that owns it. Every setting SHALL be found by Obsidian's settings search. Today the tab has six groups, in this order: "Embedding model" (embedding-model), "Index scope" (index-scope), "Index" (vault-index), "Search" (retrieval), "Search scopes" (retrieval) and "Diagnostics" (diagnostics-logging).

#### Scenario: Open the settings tab on desktop
- **WHEN** the user opens Latent's settings tab on desktop
- **THEN** it shows the group "Embedding model" with the model's status, its buttons and the settings "Hugging Face endpoint" and "Runtime file endpoint", followed by the group "Index scope" with "Use Obsidian's excluded files", "Include rules", "Exclude rules", the in-scope count, "Indexed properties" and "Returnable properties", followed by the group "Index" with the index's status and "Build index", followed by the group "Search" with "Result cutoff", followed by the group "Search scopes" with one row per scope and "Add scope", followed by the group "Diagnostics" with "Log level", "Log-file path" and "Open log folder"

#### Scenario: Find a setting through the search
- **WHEN** the user types "Log level", "endpoint", "Exclude rules", "Result cutoff" or "Add scope" into Obsidian's settings search
- **THEN** the results include Latent's matching settings, and choosing one shows the setting in Latent's tab

### Requirement: Settings that apply to one platform are shown only there
A setting or button that only works on desktop or only on mobile SHALL be shown, and found by the settings search, only on that platform. Its stored value SHALL be kept on the other platform.

#### Scenario: Desktop-only settings on a phone
- **GIVEN** the saved data, synced from a desktop, holds a custom "Log-file path"
- **WHEN** the user opens Latent's settings tab on a phone
- **THEN** the "Diagnostics" group shows "Log level" and "Copy log", and not "Log-file path" or "Open log folder"
- **AND** after the user changes "Log level" on the phone, the saved data still holds the custom path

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

### Requirement: Settings problems are logged
The plugin SHALL log, with the source `plugin-settings`: at warn, data from a newer version (both version numbers), data that cannot be read (the reason, never the file's content), and each setting that fell back to its default (its name, never its value); at info, a migration that ran (from and to version); at error, a save that failed (the reason).

#### Scenario: A setting falls back
- **GIVEN** the saved data has `logLevel` set to `"verbose"`
- **WHEN** the plugin loads
- **THEN** the log has one warn line from `plugin-settings` that names `logLevel` and does not contain `verbose`

### Requirement: Per-device settings stay on the device
A setting that applies to one device SHALL be kept in Obsidian's vault-specific local storage on that device, never in the plugin's data file, so syncing the vault does not carry it. Its change SHALL be kept at once and SHALL still be set after a restart. It SHALL NOT raise the settings version and SHALL need no migration. Today the one such setting is "Index on this device" (vault-index).

#### Scenario: A per-device setting is changed
- **WHEN** the user switches "Index on this device" off and restarts Obsidian
- **THEN** it is still off, and the plugin's data file was not written and holds no value for it

#### Scenario: Two devices
- **GIVEN** a vault synced between a laptop and a phone
- **WHEN** "Index on this device" is on on the laptop and off on the phone
- **THEN** each device keeps its own value after every sync
