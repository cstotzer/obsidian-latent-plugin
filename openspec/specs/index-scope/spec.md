# index-scope Specification

## Purpose

Decides which notes Latent may index, by the user's include and exclude rules and Obsidian's "Excluded files", in one place, and says which note properties may be embedded and which may be returned, so that content the user excluded never leaves Latent.

## Requirements

### Requirement: A note is in scope only when the rules allow it
Latent SHALL treat a note as in scope only when all of these hold: it is a Markdown note (extension `.md`); it matches at least one include rule, or "Include rules" holds no valid rule; it matches no exclude rule; and, while "Use Obsidian's excluded files" is on, Obsidian's "Excluded files" do not exclude it. Every other file SHALL be out of scope. Rules SHALL apply in the same way on desktop and mobile.

#### Scenario: No rules
- **GIVEN** "Include rules" and "Exclude rules" are empty and Obsidian's "Excluded files" list is empty
- **WHEN** Latent decides the notes `a.md`, `Projects/b.md` and the file `Projects/c.pdf`
- **THEN** `a.md` and `Projects/b.md` are in scope and `Projects/c.pdf` is not

#### Scenario: An include rule narrows the scope
- **GIVEN** "Include rules" holds `folder: Projects`
- **WHEN** Latent decides `Projects/b.md` and `a.md`
- **THEN** `Projects/b.md` is in scope and `a.md` is not

### Requirement: Exclusion wins over inclusion
A note that matches an include rule and also an exclude rule, or that Obsidian's "Excluded files" exclude while the toggle is on, SHALL be out of scope.

#### Scenario: Included and excluded
- **GIVEN** "Include rules" holds `folder: Projects` and "Exclude rules" holds `tag: #secret`
- **WHEN** Latent decides `Projects/b.md`, whose frontmatter has `tags: [secret]`
- **THEN** `Projects/b.md` is out of scope

### Requirement: Rules are written one per line with a kind
"Include rules" and "Exclude rules" SHALL each be a text box with one rule per line, written as a kind, a colon and a value. The kinds SHALL be `folder`, `glob`, `tag` and `property`, accepted in any case. Blank lines SHALL be ignored.

#### Scenario: Kinds in any case
- **GIVEN** "Exclude rules" holds `Folder: Private`, an empty line and `TAG: #secret`
- **WHEN** Latent decides `Private/a.md` and a note tagged `#secret`
- **THEN** both are out of scope

### Requirement: Folder and glob rules match the note's path
A `folder: <path>` rule SHALL match a note whose vault path starts with the folder followed by `/`, compared case-sensitively, with leading and trailing `/` of the rule ignored. A `glob: <pattern>` rule SHALL match a note whose whole vault path matches the pattern, compared case-sensitively, where `*` does not cross `/`, `**` does, and names that start with a dot are matched like others.

#### Scenario: Folder at a folder boundary
- **GIVEN** "Exclude rules" holds `folder: Private`
- **WHEN** Latent decides `Private/a.md`, `Private/sub/b.md`, `Private notes/c.md` and `private/d.md`
- **THEN** `Private/a.md` and `Private/sub/b.md` are out of scope, and `Private notes/c.md` and `private/d.md` are in scope

#### Scenario: Glob
- **GIVEN** "Exclude rules" holds `glob: **/*.secret.md`
- **WHEN** Latent decides `x.secret.md`, `a/b/y.secret.md` and `a/z.md`
- **THEN** the first two are out of scope and `a/z.md` is in scope

### Requirement: Tag and property rules match the note's metadata
A `tag: <tag>` rule SHALL match a note that has the tag in its frontmatter or text, written with or without the leading `#` and compared case-insensitively; a rule for `#a` SHALL also match the nested tag `#a/b`. A `property: <name>` rule SHALL match a note whose frontmatter has the property, whatever its value; `property: <name> = <value>` SHALL match when the property equals the value or, for a list property, holds it. Property names SHALL be compared case-insensitively.

#### Scenario: Nested tag, any case
- **GIVEN** "Exclude rules" holds `tag: #Secret`
- **WHEN** Latent decides a note with the inline tag `#secret/hr` and a note with the tag `#secretive`
- **THEN** the first is out of scope and the second is in scope

#### Scenario: Property equals a value
- **GIVEN** "Include rules" holds `property: share-with-ai = true`
- **WHEN** Latent decides a note with `share-with-ai: true`, one with `Share-With-AI: "true"`, one with `share-with-ai: false` and one without the property
- **THEN** the first two are in scope and the last two are not

#### Scenario: List property holds the value
- **GIVEN** "Exclude rules" holds `property: audience = internal`
- **WHEN** Latent decides a note with `audience: [team, internal]`
- **THEN** the note is out of scope

#### Scenario: Property exists
- **GIVEN** "Exclude rules" holds `property: draft`
- **WHEN** Latent decides a note whose frontmatter has `draft:` with no value
- **THEN** the note is out of scope

### Requirement: Invalid rules are shown and ignored
A line that is not a valid rule SHALL be shown under its text box with its line number and the reason, and SHALL NOT be used; the valid lines of the same box SHALL apply. An invalid line SHALL be kept in the box, so the user can correct it. Invalid lines include: a line without a known kind, an empty value, a glob that cannot be read (for example a missing `]`), a glob starting with `!`, and a glob that uses extended patterns such as `+(…)`.

#### Scenario: One invalid line
- **GIVEN** the user types into "Exclude rules" the lines `folder: Private`, `glob: [abc` and `tag: #secret`
- **WHEN** the user leaves the box
- **THEN** under the box it says that line 2 is not a valid glob, with the reason
- **AND** notes in `Private/` and notes tagged `#secret` are out of scope
- **AND** the box still shows all three lines after the settings tab is closed and opened again

### Requirement: Rule boxes are saved when they are left
A rule box SHALL be saved, and its rules SHALL apply, when the user leaves the box, never while the user is typing. Closing the Settings window or Obsidian while the cursor is in a box counts as leaving it, so what was typed is saved. The stored rules SHALL be shown in the box again in the same order, one per line, in the form `kind: value`.

#### Scenario: Typing does not save
- **WHEN** the user types `folder: Private` into "Exclude rules" and has not left the box
- **THEN** nothing is saved, no scope change is announced and the count is unchanged

#### Scenario: Leaving the box saves
- **WHEN** the user types `Folder:  Private/ ` into "Exclude rules" and leaves the box
- **THEN** the rule applies at once, and after a restart the box shows `folder: Private`

### Requirement: Obsidian's excluded files are honoured
The setting "Use Obsidian's excluded files" (on or off; default on) SHALL decide whether the paths in Obsidian's Settings → Files and links → "Excluded files" are out of scope. Latent SHALL match them as Obsidian does: a plain entry excludes every path that starts with it, compared case-insensitively; an entry written `/…/` is a regular expression. A change to Obsidian's list SHALL apply without restarting Obsidian.

#### Scenario: Excluded in Obsidian
- **GIVEN** "Use Obsidian's excluded files" is on and Obsidian's "Excluded files" holds `Archive`
- **WHEN** Latent decides `Archive/a.md` and `archive/b.md`
- **THEN** both are out of scope

#### Scenario: Toggle off
- **GIVEN** "Use Obsidian's excluded files" is off and Obsidian's "Excluded files" holds `Archive`
- **WHEN** Latent decides `Archive/a.md`
- **THEN** it is in scope

### Requirement: No note is in scope when Obsidian's excluded files cannot be read
When Latent cannot read Obsidian's excluded files while "Use Obsidian's excluded files" is on, it SHALL treat every note as out of scope and SHALL say so in the "Index scope" group, until the setting is turned off or the list can be read again.

#### Scenario: Obsidian's list cannot be read
- **GIVEN** "Use Obsidian's excluded files" is on and this version of Obsidian offers no way to read its excluded files
- **WHEN** the user opens the "Index scope" group
- **THEN** the group says that Obsidian's excluded files cannot be read, that no note is in scope until the setting is turned off, and the count shows 0 notes in scope

### Requirement: A note whose metadata is not read yet is not decided by tag or property
While Obsidian has not yet read a note's tags and frontmatter, a note that a tag or property rule could include or exclude SHALL NOT count as in scope. Once the metadata is read, the rules SHALL decide it.

#### Scenario: Metadata still loading
- **GIVEN** "Exclude rules" holds `tag: #secret` and Obsidian has not read the metadata of `new.md` yet
- **WHEN** Latent decides `new.md`
- **THEN** `new.md` is not in scope until its metadata is read

### Requirement: The user sees how many notes are in scope
The "Index scope" group SHALL show how many Markdown notes are in scope and how many there are in all, for example "312 of 1,204 notes in scope". The numbers SHALL be counted again when the group is shown and after each saved change in the group, not while the user types. While Obsidian is still reading metadata, the line SHALL also say how many notes are not decided yet.

#### Scenario: Count after a rule
- **GIVEN** the vault has 1,204 Markdown notes, 892 of them under `Private/`, and no rule
- **WHEN** the user adds `folder: Private` to "Exclude rules" and leaves the box
- **THEN** the group shows "312 of 1,204 notes in scope"

### Requirement: Property allowlists say which properties may be embedded and returned
The settings "Indexed properties" (properties embedded with a note's sections) and "Returnable properties" (properties that may be returned in results) SHALL each be a list of property names, empty by default, independent of each other. A property not in a list SHALL NOT be used for that purpose; the lists SHALL NOT change which notes are in scope. Aliases are names, not properties: a name lookup SHALL match and return them whatever "Returnable properties" says (ADR 0012).

#### Scenario: Default lists
- **WHEN** the plugin loads with no saved data
- **THEN** "Indexed properties" and "Returnable properties" are empty, and no property is embedded or returnable

#### Scenario: Independent lists
- **GIVEN** "Indexed properties" holds `status` and "Returnable properties" holds `owner`
- **THEN** `status` may be embedded but not returned, and `owner` may be returned but not embedded

#### Scenario: Aliases in a name lookup
- **GIVEN** "Returnable properties" is empty and an in-scope note has the alias `Q3 roadmap`
- **WHEN** a find-note call with the query `Q3 roadmap` is made, and a search that finds the same note
- **THEN** the find-note hit carries `matchedOn: 'alias'` and the alias `Q3 roadmap`, and the search hit carries no `aliases` property, and a search filter on the property `aliases` is refused with `invalid-argument`, as for any property not on the list

### Requirement: Property names are entered as a list
"Indexed properties" and "Returnable properties" SHALL each be entered as names separated by commas and saved when the field is left. Names SHALL be compared case-insensitively; blank entries and repeated names SHALL be dropped, keeping the first spelling.

#### Scenario: Names in any case
- **GIVEN** "Returnable properties" holds `Status, status, , owner`
- **WHEN** the user leaves the field
- **THEN** the list holds `Status` and `owner`, and a note's property `STATUS` may be returned

### Requirement: The Index scope group holds the scope settings
The settings tab SHALL show the group "Index scope" with, in this order: "Use Obsidian's excluded files" (toggle), "Include rules" and "Exclude rules" (text boxes with the rule syntax in their descriptions), the in-scope count, "Indexed properties" and "Returnable properties". The rows SHALL be the same on desktop and mobile, SHALL be found by the settings search, and the group SHALL have no button.

#### Scenario: Open the group on a phone
- **WHEN** the user opens Latent's settings tab on a phone
- **THEN** the "Index scope" group shows the same rows as on desktop, and a rule typed into "Exclude rules" is saved when the user leaves the box

### Requirement: Scope changes are announced
Latent SHALL announce, to the parts of the plugin that keep or serve notes, each change that may move notes in or out of scope: a saved change of the rules or of "Use Obsidian's excluded files", and, where Obsidian reports it, a change of Obsidian's "Excluded files"; where Obsidian does not report it, the new list SHALL apply at Latent's next decision. A saved change of a property list SHALL be announced separately. An announcement SHALL say what changed, without rule values or note paths.

#### Scenario: A saved rule change
- **WHEN** the user changes "Exclude rules" and leaves the box
- **THEN** one scope change for the rules is announced

#### Scenario: Typing announces nothing
- **WHEN** the user types into "Exclude rules" without leaving the box
- **THEN** no scope change is announced

#### Scenario: Obsidian reports a change of its excluded files
- **GIVEN** "Use Obsidian's excluded files" is on
- **WHEN** the user adds a folder to Obsidian's "Excluded files"
- **THEN** one scope change for Obsidian's excluded files is announced

### Requirement: Index scope logs counts and invalid rules
Latent SHALL log with the source `index-scope`: at info, each saved change of the scope settings, with the number of rules per kind in each list, the state of "Use Obsidian's excluded files", the number of notes in scope and the number in all; at warn, each invalid rule (its list, line number and reason) and, once per session, that Obsidian's excluded files cannot be read; at debug, the rule values.

#### Scenario: Excluded files cannot be read
- **GIVEN** "Use Obsidian's excluded files" is on and Obsidian's excluded files cannot be read
- **WHEN** the count is shown twice in one session
- **THEN** the log has exactly one warn line from `index-scope` saying so

### Requirement: Rule values and note paths are logged only at debug
A decision for a single note SHALL NOT be logged at any level. No note path, folder name, glob, tag, property name or property value SHALL be logged at info or warn, including in the line for an invalid rule.

#### Scenario: A rule change at level info
- **GIVEN** the log level is info
- **WHEN** the user saves "Exclude rules" with `folder: Private` and `tag: #hr`
- **THEN** the log has an info line from `index-scope` with one folder rule, one tag rule and the counts
- **AND** no line contains `Private` or `hr`

#### Scenario: An invalid rule
- **WHEN** the user saves "Exclude rules" with `glob: [secret` on line 3
- **THEN** the log has a warn line from `index-scope` that names "Exclude rules", line 3 and the reason, and does not contain `secret`
