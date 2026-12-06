## ADDED Requirements

### Requirement: Mirror endpoints are tried first
Latent SHALL offer two text settings, default empty: "Hugging Face endpoint" (`huggingFaceEndpoint`, Hugging Face's layout, for the model, tokenizer and configuration files) and "Runtime file endpoint" (`runtimeEndpoint`, jsDelivr's layout, for the runtime binary). A usable endpoint SHALL give each file it serves an address at the upstream path, tried before the upstream address, which stays next. An empty one SHALL change nothing; a change SHALL apply from the next download.

#### Scenario: Settings and defaults
- **WHEN** the user opens the "Embedding model" group on desktop or mobile for the first time
- **THEN** it shows "Hugging Face endpoint" and "Runtime file endpoint", both empty

#### Scenario: Any address is checked
- **WHEN** a file arrives from an endpoint address
- **THEN** it is checked against its pinned size and checksum as from any other address

#### Scenario: No endpoint set
- **WHEN** both endpoints are empty and the model is downloaded
- **THEN** every file is requested from its upstream address only, as before

#### Scenario: Hugging Face endpoint set
- **WHEN** "Hugging Face endpoint" holds a usable address and the model is downloaded
- **THEN** the model, tokenizer and configuration files are requested first from that address, at the pinned model and revision, and the runtime binary is requested from its upstream address

#### Scenario: Runtime file endpoint set
- **WHEN** "Runtime file endpoint" holds a usable address and the model is downloaded
- **THEN** the runtime binary is requested first from that address, at the pinned runtime version, and the other files are requested as the Hugging Face endpoint says

#### Scenario: The endpoint fails
- **WHEN** an endpoint address cannot be reached, answers with an error status, or delivers a file whose checksum does not match
- **THEN** the file is downloaded from its upstream address instead, and the log names the endpoint's host and why it was abandoned

#### Scenario: The endpoint changes between downloads
- **WHEN** part of a file is stored, the user changes an endpoint, and then selects "Continue the download"
- **THEN** the stored parts are kept and the download continues after them from the new first address

#### Scenario: Mobile
- **WHEN** the endpoints are set on iOS or Android
- **THEN** they apply as on desktop

### Requirement: Endpoints are checked before use
An endpoint SHALL be used only when it is an absolute `https` address with no user name, password, query or fragment. An endpoint that fails a check SHALL NOT be used, SHALL show its reason below its field, and SHALL be logged with the reason, never its value. A typed value that fails a check SHALL NOT be saved; a stored one SHALL be kept and not used.

#### Scenario: Plain http
- **WHEN** the user types an address that starts with `http://` into an endpoint field
- **THEN** the field shows that only `https` addresses are used, the value is not saved, and no request goes to that address

#### Scenario: Credentials in the address
- **WHEN** the user types an address with a user name or password (for example `https://user:token@repo.example.com/…`) into an endpoint field
- **THEN** the field says that the address must not hold a user name or password, the value is not saved, and the value does not appear in the log

#### Scenario: Not an address
- **WHEN** the user types text that is not an absolute address, or an address with a query or fragment
- **THEN** the field shows the reason and the value is not saved

#### Scenario: An invalid value is already stored
- **WHEN** the stored data holds an endpoint that fails a check and the model is downloaded
- **THEN** the download uses the upstream addresses for the files that endpoint would serve, the log has one warning naming the setting and the reason, and the settings field shows the reason when the group is opened

#### Scenario: Trailing slash
- **WHEN** an endpoint ends with one or more slashes
- **THEN** it gives the same addresses as without them

### Requirement: Model files can be imported from the device
The "Embedding model" group SHALL have a button "Import files…" (desktop and mobile) while the model is not complete and nothing runs. It SHALL open the device's file picker for one or more files. Each file SHALL be matched to a missing pinned file by size, then SHA-256, never by name, and stored in the download's cache without a network request. Unmatched files SHALL be listed and ignored. Progress SHALL show as for a download, with bounded memory.

#### Scenario: Import the five files
- **WHEN** the model is not downloaded and the user picks the five pinned files, copied from another device
- **THEN** each file is stored as complete, no network request is made, and the status ends "ready"

#### Scenario: A renamed file
- **WHEN** a picked file has another name than the pinned file but the same size and checksum
- **THEN** it is imported as that pinned file

#### Scenario: A file that matches nothing
- **WHEN** a picked file has the size of no missing pinned file, or has a pinned size but another checksum
- **THEN** it is not stored, and the outcome lists it by name and size as not part of the model

#### Scenario: Some files only
- **WHEN** the user picks only some of the pinned files
- **THEN** those are stored, the status says the model is partly there, and a later download or import fetches only the missing files

#### Scenario: A file already stored
- **WHEN** a picked file matches a pinned file that is already complete in the cache
- **THEN** it is skipped without being read again

#### Scenario: A partly downloaded file
- **WHEN** a picked file matches a pinned file whose download stopped partway
- **THEN** the stored parts are discarded and the imported file is stored as complete

#### Scenario: Cancel an import
- **WHEN** the user selects "Cancel" while a file is being imported
- **THEN** the import stops after the slice being read, the file in progress is not stored, files already imported stay complete, and the notice says the import was cancelled

#### Scenario: Import while a download runs
- **WHEN** a download runs in this window
- **THEN** "Import files…" is not offered until the download ends

#### Scenario: Another window holds the file
- **WHEN** another window is downloading or importing a pinned file that a picked file matches
- **THEN** that file is skipped here, the other matched files are imported, and the status says the model is downloading in another window

#### Scenario: Mobile
- **WHEN** the user selects "Import files…" on iOS or Android
- **THEN** the system's file picker opens, and the import behaves as on desktop

## MODIFIED Requirements

### Requirement: A file's addresses are tried in order
Latent SHALL try a file's addresses in order: first the address of a usable mirror endpoint (see "Mirror endpoints are tried first"), then the file's pinned addresses in their pinned order. Each pinned address is the file's upstream source at an exact revision (Hugging Face at a pinned commit; jsDelivr at the exact runtime version); Latent hosts no copy of its own. An address that fails is abandoned for that file, and the next address, if there is one, continues the file.

#### Scenario: The file's address answers
- **WHEN** a file is missing from the cache and its first address delivers it with the pinned size and checksum
- **THEN** the file is downloaded from that address and no later address is contacted for it

#### Scenario: An address fails and another follows
- **WHEN** a file has more than one address and an address cannot be reached, answers with an error status, or delivers content whose checksum does not match
- **THEN** Latent downloads the file from the next address instead and logs why the failed address was abandoned

#### Scenario: Every address fails
- **WHEN** no address delivers a file with the pinned size and checksum
- **THEN** the download of that file fails with an error that names the file and, for each address, its host, the reason it failed (unreachable, HTTP status, wrong size, checksum mismatch) and a hint for the kind of failure; parts already stored and checked stay in the cache for a later download, and no complete entry exists for the file

### Requirement: Failures carry a hint
When a file cannot be downloaded from any address, the message SHALL name the file, each host tried with its reason, and a hint for the kind of failure (untrusted certificate, proxy login, host not found, refused by a filter, no answer in time, other). The certificate, host-not-found and filter hints SHALL also point to the endpoints and the import. The hint SHALL show in the group's status, the notice and the self-test's failure notice.

#### Scenario: Certificate not trusted
- **WHEN** every address fails because the certificate is not trusted (for example, a TLS-inspecting proxy whose root certificate is not installed)
- **THEN** the message names each host and says to install the company's root certificate in the operating system's certificate store, on Linux names the NSS database, and points to the endpoints and the import

#### Scenario: Blocked by a proxy filter
- **WHEN** the proxy refuses the host, or answers HTTP 403
- **THEN** the message names the host, says that a network filter blocked it and that the IT department can allow it, and points to the endpoints and the import

#### Scenario: Host cannot be found
- **WHEN** a host name does not resolve, for example because the network blocks it
- **THEN** the message names the host, says to check the internet connection and that the host may be blocked in a company network, and points to the endpoints and the import

#### Scenario: Proxy wants a login
- **WHEN** a proxy answers that it needs a login
- **THEN** the message says that Obsidian uses the operating system's proxy settings and that the login is set up there

#### Scenario: No answer in time
- **WHEN** a host does not answer a part in time on every try
- **THEN** the message names the host and says to try again later

#### Scenario: A failure with no known kind
- **WHEN** the failure's reason matches no known kind (for example, an unknown error text on a phone)
- **THEN** the message names each host and its reason as received, with a general hint to check the network connection and the log

### Requirement: One download runs at a time
Latent SHALL run at most one model download or import per window. A second download request while a download runs SHALL join the running download, not start another; a download request while an import runs SHALL wait for the import and then download what is still missing. An import SHALL NOT start while a download runs. A file being downloaded or imported in another window of the same app SHALL NOT be written at the same time here; the status SHALL say it is downloading in another window.

#### Scenario: Download and self-test together
- **WHEN** the self-test starts while a download from the settings runs, or the other way round
- **THEN** one download runs, the self-test waits for it and then continues, and both show the same progress

#### Scenario: Self-test during an import
- **WHEN** the self-test starts while an import runs
- **THEN** it waits for the import, then downloads only the files still missing, and continues

#### Scenario: Another window downloads
- **WHEN** a second Obsidian window (another vault on the same device) is downloading a file this window needs
- **THEN** this window does not request that file, its status says the model is downloading in another window, and "Download" can be selected again once that window is done

### Requirement: The user downloads the model from the settings
Latent's settings SHALL have a group "Embedding model", on desktop and mobile, showing the model's status (not downloaded, partly downloaded, downloading, importing, ready, failed, or downloading in another window), the storage used, a button "Download" for the missing files, "Import files…" and the two endpoint settings. Nothing SHALL be downloaded at plugin load or without the user's action.

#### Scenario: Model not downloaded
- **WHEN** the user opens the group and no model file is in the cache
- **THEN** the status says the model is not downloaded, the storage used is 0 MB, and "Download" and "Import files…" are shown

#### Scenario: Download from the settings
- **WHEN** the user selects "Download"
- **THEN** the missing files are downloaded from their addresses as the self-test downloads them, and the status ends "ready" with the storage used

#### Scenario: Model ready
- **WHEN** the user opens the group and every file is complete in the cache
- **THEN** the status says the model is ready, the storage used is shown, and neither "Download" nor "Import files…" is shown; the endpoint settings are shown

#### Scenario: Plugin loads
- **WHEN** Latent loads, whatever the state of the cache and the endpoints
- **THEN** no file is requested until the user selects "Download" or runs the self-test

#### Scenario: Mobile
- **WHEN** the user opens the group on iOS or Android and the model is not complete
- **THEN** the "Download" row states the download size and warns that it may use mobile data, and the download behaves as on desktop

### Requirement: The embedding runtime never logs content
Log lines from the embedding runtime SHALL carry file names, hosts, sizes, durations, counts, statuses, failure kinds and reasons, and SHALL NOT carry the text being embedded, the smoke-test texts or any vector. Hosts SHALL be logged without path or query string, also for retried and abandoned parts and for endpoints. An endpoint's path and value SHALL NOT be logged. The names of imported files SHALL be logged only at debug level.

#### Scenario: Logging a batch
- **WHEN** a batch is embedded at log level debug
- **THEN** the log line holds the number of texts, their token counts and the duration, and no text and no vector

#### Scenario: Logging a download
- **WHEN** a file is downloaded
- **THEN** the log lines name the file, the host (without path or query), the size, the duration and, for a resumed file, the byte it resumed from

#### Scenario: Logging a failed try
- **WHEN** a part fails and is tried again, or an address is abandoned
- **THEN** the warning names the file, the host (without path or query), the status or reason and the failure kind, and holds no address with a path or signature

#### Scenario: Logging an endpoint
- **WHEN** a download uses an endpoint, or skips one that fails its checks
- **THEN** the log names the endpoint's host, or the setting and the reason it was skipped, and never the endpoint's path, the whole address or a user name or password

#### Scenario: Logging an import
- **WHEN** the user imports files at log level info
- **THEN** the log holds the number of files picked and matched, the bytes and the duration, and for each file that matched nothing its size only; the picked files' names appear only at log level debug
