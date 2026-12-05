# diagnostics-logging Specification

## Purpose

Gives the whole of Latent one diagnostic log: lines with time, level and source, filtered by a level the user sets, with credentials and note content removed, written to a rotating file (outside the vault on desktop, in the plugin folder on mobile) and mirrored to the developer console for errors and warnings.

## Requirements

### Requirement: Every log line has a time, a level and a source
Every line the plugin logs SHALL show the local time with its UTC offset, the level (error, warn, info or debug) and the source that logged it: the capability name, for example `plugin-settings`, or the module name for code without one. A message that spans several lines SHALL stay within one log entry.

#### Scenario: Settings from a newer version
- **GIVEN** "Log level" is info and the saved data has `settingsVersion` 2
- **WHEN** the plugin loads
- **THEN** the log has one line with the current local time and UTC offset, the level warn, the source `plugin-settings` and both version numbers

#### Scenario: A multi-line error
- **WHEN** the log file cannot be written and the error's text has two lines
- **THEN** the log has one entry at level error with the source `diagnostics-logging` and both lines, the second indented

### Requirement: The log level filters what is logged
The plugin SHALL offer the setting "Log level" (`logLevel`; error, warn, info or debug; default info; desktop and mobile). It SHALL log a message only when its level is at or above the setting, in the order error > warn > info > debug. A stored value that is not one of the four SHALL fall back to info.

#### Scenario: Default level
- **GIVEN** "Log level" has never been changed
- **WHEN** the plugin logs one message at each level
- **THEN** the log has the error, warn and info messages and not the debug message

#### Scenario: Level error
- **GIVEN** "Log level" is error
- **WHEN** the plugin logs a warning
- **THEN** that warning is not in the log

### Requirement: A level change applies at once
When the user changes "Log level", the plugin SHALL filter by the new level from the next message on, without restarting Obsidian or the plugin.

#### Scenario: Raise the level to debug
- **GIVEN** "Log level" is info
- **WHEN** the user picks debug in the settings tab and the plugin then logs a debug message
- **THEN** that debug message is in the log, and Obsidian was not restarted

### Requirement: Tokens and credentials never reach the log
Before any line reaches a log file or the developer console, the plugin SHALL replace with a placeholder: GitHub tokens, `Authorization` header and Bearer values, values of keys and environment variables whose names mark them as secrets (token, secret, password, API key and the like), passwords in URLs, and secret values the plugin registered. The rest of the line SHALL stay readable.

#### Scenario: A token in an error message
- **WHEN** the plugin logs an error whose text contains a GitHub personal access token
- **THEN** neither the log file nor the developer console contains the token
- **AND** the line shows a placeholder in its place and the rest of the error text

#### Scenario: A secret-named key in details
- **WHEN** the plugin logs details that hold `apiKey` and `port`
- **THEN** the log shows the value of `port` and a placeholder instead of the value of `apiKey`

#### Scenario: A Bearer value
- **WHEN** the plugin logs a message that contains `Authorization: Bearer abcdefgh12345678`
- **THEN** the log shows `Authorization:` followed by a placeholder

#### Scenario: A registered secret
- **GIVEN** a capability registered a secret value of 8 or more characters
- **WHEN** that value appears anywhere in a later log line
- **THEN** the line shows a placeholder instead

### Requirement: Note content never reaches the log
At every level, the plugin SHALL replace the value under any key named `content`, `text`, `body`, `snippet`, `excerpt`, `markdown`, `chunk`, `passage` or `query` (any letter case, at any depth of the details) with a placeholder that gives only the value's length. Keys that merely contain one of these words, such as `contentLength`, SHALL stay as they are.

#### Scenario: A section passed as details at debug
- **GIVEN** "Log level" is debug
- **WHEN** the plugin logs details `{ path: "Notes/a.md", text: "my private note" }`
- **THEN** the log shows the path and a placeholder with the length 15, and not `my private note`

#### Scenario: Nested content
- **WHEN** the plugin logs details whose list of results holds entries with a `snippet`
- **THEN** no snippet text is in the log, and each entry shows a placeholder with its length

#### Scenario: A key that only contains a content word
- **WHEN** the plugin logs details `{ contentLength: 120 }`
- **THEN** the log shows `contentLength` with 120

### Requirement: The desktop log file is outside the vault by default, one per vault
On desktop, while "Log-file path" is empty, the plugin SHALL write the log to a file in the operating system's log folder, outside the vault, created when missing. The file name SHALL be the vault's name followed by a short id derived from the vault's location, so two vaults with the same name get different files and a vault keeps its file across restarts. Characters a file name cannot hold SHALL be replaced.

#### Scenario: Default path on macOS
- **GIVEN** the vault is named `Notes` and "Log-file path" is empty
- **WHEN** the plugin starts on macOS
- **THEN** it writes the log to `~/Library/Logs/latent/Notes-<id>.log`, where `<id>` is the vault's short id

#### Scenario: Default path on Windows
- **GIVEN** the vault is named `Notes` and "Log-file path" is empty
- **WHEN** the plugin starts on Windows
- **THEN** it writes the log to `%LOCALAPPDATA%\latent\logs\Notes-<id>.log`

#### Scenario: Default path on Linux
- **GIVEN** the vault is named `Notes`, "Log-file path" is empty and `XDG_STATE_HOME` is not set
- **WHEN** the plugin starts on Linux
- **THEN** it writes the log to `~/.local/state/latent/logs/Notes-<id>.log`

#### Scenario: Two vaults with the same name
- **GIVEN** two vaults are both named `Notes`, in different folders
- **WHEN** both are open in Obsidian at the same time
- **THEN** each writes to its own log file, and no line of one vault is in the other's file

#### Scenario: Vault name with characters a file name cannot hold
- **GIVEN** the vault is named `Work: 2026/Q4`
- **WHEN** the plugin starts with "Log-file path" empty
- **THEN** the log file is in the default folder, its name contains no `:` or `/`, and nothing is written into the vault

### Requirement: The user can set the desktop log-file path
On desktop the plugin SHALL offer the setting "Log-file path" (`logFilePath`; an absolute file path, or empty; default empty). Empty means the default path, which the field SHALL show as its placeholder. When the path changes, new lines SHALL go to the new file without a restart once the user has stopped typing; the old file keeps its lines. A custom path's folder SHALL NOT be created. On mobile the setting is neither shown nor used.

#### Scenario: Placeholder shows the default
- **GIVEN** "Log-file path" is empty
- **WHEN** the user opens the "Diagnostics" group on desktop
- **THEN** the field's placeholder shows the full default path for this vault

#### Scenario: Switch to a custom path
- **GIVEN** the folder of a custom path exists
- **WHEN** the user enters that absolute path into "Log-file path" and the plugin then logs a message
- **THEN** the message is in the custom file, without restarting Obsidian
- **AND** the default file still holds the lines logged before the change

#### Scenario: Back to the default
- **GIVEN** "Log-file path" holds a custom path
- **WHEN** the user clears the field
- **THEN** the next lines go to the default file again

### Requirement: The desktop log file rotates by size
On desktop, when the log file reaches 5 MB, the plugin SHALL move it aside as an old log file next to it and continue in a new, empty file, keeping the three most recent old files. A file of 5 MB or more when the plugin opens it SHALL be rotated first. This SHALL apply to the default and to a custom path. A line SHALL never be split between two files.

#### Scenario: The file reaches 5 MB
- **GIVEN** the log file is just under 5 MB and three old log files exist
- **WHEN** the plugin logs a line that takes the file to 5 MB or more, and then another line
- **THEN** the file holding the first line is the most recent old file, three old files remain, and the second line is the first line of the new file

#### Scenario: A large file at start
- **GIVEN** the log file is larger than 5 MB
- **WHEN** the plugin starts
- **THEN** that file is now the most recent old file and the plugin writes to a new, empty file

### Requirement: The mobile log file is in the plugin folder and rotates by size
On mobile the plugin SHALL write the log to a log file in a logs folder inside Latent's own plugin folder in the vault's configuration folder, created when missing, in the same line format and with the same redaction. When the file reaches 1 MB it SHALL become the one old file, replacing an earlier one, and the plugin SHALL continue in a new file.

#### Scenario: First start on a phone
- **WHEN** Latent starts on a phone and logs a line at info
- **THEN** the line is in the log file in the logs folder inside Latent's plugin folder

#### Scenario: The file reaches 1 MB
- **GIVEN** on a phone the log file is just under 1 MB and one old file exists
- **WHEN** the plugin logs enough lines to take the file to 1 MB or more
- **THEN** the old file holds the full file, the earlier old file is gone, and new lines go to a new log file

### Requirement: An unwritable log file is reported once and logging goes on in the developer console
When the log file's folder cannot be created or the file cannot be written, on desktop or mobile, the plugin SHALL show one notice that names the path and the reason, then write every line at the current level to the developer console instead, and keep working. It SHALL try a file again when "Log-file path" changes (desktop) or the plugin next starts.

#### Scenario: Custom folder does not exist
- **WHEN** the user sets "Log-file path" to a file in a folder that does not exist
- **THEN** one notice says that the log file cannot be written and names the path and the reason
- **AND** the next info line shows in the developer console

#### Scenario: Write fails later
- **GIVEN** the log is written to a file
- **WHEN** a later write to it fails
- **THEN** one notice names the path and the reason, and later lines go to the developer console without another notice

#### Scenario: Fix the path
- **GIVEN** a notice reported an unwritable log file on desktop
- **WHEN** the user changes "Log-file path" to a writable file
- **THEN** new lines are written to that file and no longer to the developer console

### Requirement: Errors and warnings also show in the developer console
While the log file can be written, the plugin SHALL also write each error and warning line to the developer console, redacted like the file and marked as Latent's. Info and debug lines SHALL go only to the file.

#### Scenario: An error line
- **WHEN** the plugin logs an error
- **THEN** the line is in the log file and in the developer console

#### Scenario: An info line
- **WHEN** the plugin logs at info
- **THEN** the line is in the log file and not in the developer console

### Requirement: Logging never breaks or blocks the plugin
Logging SHALL NOT throw into the code that logs and SHALL NOT make it wait for storage. When more than 1 MB of lines waits to be written, new lines SHALL be dropped and later one line SHALL say how many. A detail that cannot be turned into text SHALL be replaced; a line that cannot be redacted SHALL be replaced by a short line, never written unredacted. Lines logged before the log file opens SHALL reach it.

#### Scenario: Value that cannot be formatted
- **WHEN** the plugin logs details that refer to themselves
- **THEN** the code that logged keeps running, and the log has the message with a replacement for the details

#### Scenario: Storage far behind
- **GIVEN** more than 1 MB of log lines is still waiting to be written
- **WHEN** the plugin logs more lines
- **THEN** those lines are dropped, and once the waiting lines are written the file gets one line that says how many were dropped

#### Scenario: Lines from before the file opens
- **WHEN** the plugin logs a settings warning while it loads, before the log file is open
- **THEN** the warning is in the log file once it opens, before later lines

### Requirement: Pending lines are written when the plugin unloads
When the plugin unloads (the user disables it, or Obsidian closes it), the plugin SHALL start writing the lines logged so far to the log file, on desktop and on mobile. Obsidian does not wait for that write to finish. On mobile, the operating system may end the app without unloading the plugin, so lines logged just before that may be lost.

#### Scenario: Disable the plugin
- **WHEN** the plugin logs a message and the user disables the plugin right afterwards
- **THEN** the write of the pending lines has started when the plugin unloads
- **AND** once that write completes, the message is in the log file

### Requirement: The Diagnostics group offers the log settings and the log file
The settings tab SHALL have a group "Diagnostics" with "Log level" on every platform. On desktop it SHALL also show "Log-file path" and an "Open log folder" button that opens the folder of the current log file in the system file manager, or shows a notice naming the folder when it does not exist. On mobile it SHALL show a "Copy log" button that copies the current log file to the clipboard and confirms it with a notice.

#### Scenario: Open the folder
- **GIVEN** on desktop the log is written to the default path
- **WHEN** the user clicks "Open log folder"
- **THEN** the system file manager shows the folder that holds the log file

#### Scenario: Folder missing
- **GIVEN** on desktop "Log-file path" points into a folder that does not exist
- **WHEN** the user clicks "Open log folder"
- **THEN** a notice says the folder does not exist and names it

#### Scenario: Copy the log on a phone
- **GIVEN** Latent logged lines on a phone
- **WHEN** the user taps "Copy log"
- **THEN** the clipboard holds the lines of the current log file, including the last line logged before the tap, and a notice confirms it

### Requirement: Log problems are logged where they can be
The plugin SHALL log, with the source `diagnostics-logging`: at info, a "Log level" change (old and new level); at warn, dropped lines (how many) and an old file that could not be rotated or removed (the reason); at error, a log file that cannot be written (path and reason), which then reaches the developer console. The vault's absolute path SHALL NOT be logged at any level.

#### Scenario: Level change is logged
- **GIVEN** "Log level" is info
- **WHEN** the user picks warn
- **THEN** the log has one info line from `diagnostics-logging` with both levels, written before the new level applies
