## ADDED Requirements

### Requirement: The user downloads the model from the settings
Latent's settings SHALL have a group "Embedding model", on desktop and mobile. It SHALL show the model's status (not downloaded, partly downloaded, downloading, ready, failed, or downloading in another window), the storage the model uses on the device, and a button "Download" that downloads the missing files. Nothing SHALL be downloaded at plugin load or without the user's action.

#### Scenario: Model not downloaded
- **WHEN** the user opens the group and no model file is in the cache
- **THEN** the status says the model is not downloaded, the storage used is 0 MB, and "Download" is shown

#### Scenario: Download from the settings
- **WHEN** the user selects "Download"
- **THEN** the missing files are downloaded from their addresses as the self-test downloads them, and the status ends "ready" with the storage used

#### Scenario: Model ready
- **WHEN** the user opens the group and every file is complete in the cache
- **THEN** the status says the model is ready, the storage used is shown, and "Download" is not shown

#### Scenario: Plugin loads
- **WHEN** Latent loads, whatever the state of the cache
- **THEN** no file is requested until the user selects "Download" or runs the self-test

#### Scenario: Mobile
- **WHEN** the user opens the group on iOS or Android and the model is not complete
- **THEN** the "Download" row states the download size and warns that it may use mobile data, and the download behaves as on desktop

### Requirement: Download progress is shown
While a download runs, Latent SHALL show its progress in megabytes received of the total, both in the "Embedding model" group, when it is open, and in a notice that stays open and updates until the download ends. The notice SHALL end with the outcome: ready, cancelled, or failed with its hint.

#### Scenario: Progress moves
- **WHEN** a download runs and a part has been stored
- **THEN** the group's status and the notice show the megabytes received so far and the total

#### Scenario: Download ends
- **WHEN** the download finishes, is cancelled or fails
- **THEN** the notice shows that outcome and then closes after its usual time, and the group's status shows the new state

#### Scenario: Settings opened during a download
- **WHEN** the user opens the group while a download started elsewhere (by the self-test) is running
- **THEN** the group shows that download's progress, not a second download

### Requirement: One download runs at a time
Latent SHALL run at most one model download per window. A second request while one runs SHALL join the running download, not start another. A file being downloaded in another window of the same app SHALL NOT be downloaded at the same time here; the status SHALL say it is downloading in another window.

#### Scenario: Download and self-test together
- **WHEN** the self-test starts while a download from the settings runs, or the other way round
- **THEN** one download runs, the self-test waits for it and then continues, and both show the same progress

#### Scenario: Another window downloads
- **WHEN** a second Obsidian window (another vault on the same device) is downloading a file this window needs
- **THEN** this window does not request that file, its status says the model is downloading in another window, and "Download" can be selected again once that window is done

### Requirement: A download can be cancelled
While a download runs, the group SHALL show a button "Cancel". Cancelling SHALL stop the download after the part in flight, keep the parts already stored for a later download, and end with the status "partly downloaded".

#### Scenario: Cancel mid-download
- **WHEN** the user selects "Cancel" while a file is half downloaded
- **THEN** no further part is requested once the part in flight has arrived, the status says the model is partly downloaded with the megabytes stored, and the notice says the download was cancelled

#### Scenario: Cancel during a pause between tries
- **WHEN** the user selects "Cancel" while the download waits to try a part again
- **THEN** the download stops at once, without the next try

#### Scenario: Cancel the self-test's download
- **WHEN** the user cancels a download the self-test started
- **THEN** the self-test ends at the download step with a notice that the download was cancelled

### Requirement: Downloads resume
Parts of a file already stored and checked SHALL survive a cancel, a reload, a restart of Obsidian or the app being put in the background. The next download SHALL check the stored parts again and continue after them, from the file's first address that answers. A file that fails its checksum at the end SHALL be discarded and downloaded from the beginning.

#### Scenario: Reload mid-download
- **WHEN** Obsidian is reloaded while a file is half downloaded, and the user then selects "Download"
- **THEN** the download continues after the parts already stored, the log names the byte it resumed from, and the finished file passes its checksum

#### Scenario: Stored parts no longer match
- **WHEN** the stored parts of a partial file are incomplete or cannot be read when a download resumes
- **THEN** the partial file is discarded and that file is downloaded from the beginning

#### Scenario: Checksum mismatch after a resume
- **WHEN** a resumed file is complete but its checksum does not match the pinned one
- **THEN** everything stored for it is discarded, the mismatch is logged, and the next address, if there is one, is tried from the beginning

#### Scenario: Mobile in the background
- **WHEN** the app is put in the background on iOS or Android during a download, and the request in flight fails because of it
- **THEN** the part is tried again when the app is active again, and if the app was closed, the next download resumes after the stored parts

### Requirement: Parts are retried
A part that fails with a passing problem (no answer in time, a dropped or refused connection, the network changed, a host name that does not resolve, HTTP 5xx or 429) SHALL be tried again on the same address, a limited number of times, with a pause between tries. A failure that a retry does not fix SHALL end the address at once: HTTP 4xx other than 429, a certificate error, a proxy that wants a login or refuses the host, a response that does not fit the request, or a checksum mismatch.

#### Scenario: A passing failure
- **WHEN** one part times out and its next try succeeds
- **THEN** the download goes on from that address, and the log has one warning for the failed try

#### Scenario: The tries run out
- **WHEN** a part fails with a passing problem on every try
- **THEN** that address is abandoned for the file and the next address, if there is one, continues the file

#### Scenario: A failure a retry cannot fix
- **WHEN** a part fails with HTTP 404 or a certificate error
- **THEN** it is not tried again on that address, and the next address, if there is one, continues the file

### Requirement: Failures carry a hint
When a file cannot be downloaded from any address, the message SHALL name the file, each host tried with its reason, and a hint for the kind of failure: an untrusted certificate, a proxy that wants a login, a host that cannot be found, a host refused by a filter, no answer in time, or another failure. The hint SHALL be shown in the group's status, the notice and the self-test's failure notice.

#### Scenario: Certificate not trusted
- **WHEN** every address fails because the certificate is not trusted (for example, a TLS-inspecting proxy whose root certificate is not installed)
- **THEN** the message names each host and says to install the company's root certificate in the operating system's certificate store, and on Linux names the NSS database

#### Scenario: Blocked by a proxy filter
- **WHEN** the proxy refuses the host, or answers HTTP 403
- **THEN** the message names the host and says that a network filter blocked it and that the IT department can allow it

#### Scenario: Host cannot be found
- **WHEN** a host name does not resolve, for example because the network blocks it
- **THEN** the message names the host and says to check the internet connection and that the host may be blocked in a company network

#### Scenario: Proxy wants a login
- **WHEN** a proxy answers that it needs a login
- **THEN** the message says that Obsidian uses the operating system's proxy settings and that the login is set up there

#### Scenario: No answer in time
- **WHEN** a host does not answer a part in time on every try
- **THEN** the message names the host and says to try again later

#### Scenario: A failure with no known kind
- **WHEN** the failure's reason matches no known kind (for example, an unknown error text on a phone)
- **THEN** the message names each host and its reason as received, with a general hint to check the network connection and the log

### Requirement: The user can remove the model
The group SHALL have a button "Remove" when any model file, complete or partial, is on the device and no download runs. It SHALL ask for confirmation, then delete every complete and partial file of the model from the device's cache. The model loaded in a running worker SHALL keep working until the worker stops.

#### Scenario: Remove after confirmation
- **WHEN** the user selects "Remove" and confirms
- **THEN** every file of the model is deleted from the cache, the status says not downloaded, the storage used is 0 MB, and the removal is logged

#### Scenario: Remove cancelled
- **WHEN** the user selects "Remove" and then cancels the dialog
- **THEN** nothing is deleted

#### Scenario: Remove during a download
- **WHEN** a download runs
- **THEN** "Remove" is not available until the download ends

## MODIFIED Requirements

### Requirement: A file's addresses are tried in order
Latent SHALL try a file's pinned addresses in their pinned order. For the default model each file has one address, its upstream source pinned to an exact revision (Hugging Face at a pinned commit for the model, tokenizer and configuration files; jsDelivr at the exact runtime version for the runtime binary); Latent hosts no copy of its own. An address that fails is abandoned for that file, and the next address, if there is one, continues the file.

#### Scenario: The file's address answers
- **WHEN** a file is missing from the cache and its first address delivers it with the pinned size and checksum
- **THEN** the file is downloaded from that address and no later address is contacted for it

#### Scenario: An address fails and another follows
- **WHEN** a file has more than one address and an address cannot be reached, answers with an error status, or delivers content whose checksum does not match
- **THEN** Latent downloads the file from the next address instead and logs why the failed address was abandoned

#### Scenario: Every address fails
- **WHEN** no address delivers a file with the pinned size and checksum
- **THEN** the download of that file fails with an error that names the file and, for each address, its host, the reason it failed (unreachable, HTTP status, wrong size, checksum mismatch) and a hint for the kind of failure; parts already stored and checked stay in the cache for a later download, and no complete entry exists for the file

### Requirement: Large files are downloaded in parts
Latent SHALL download a file in consecutive byte ranges, parts of a bounded size, and SHALL accept a host that ignores the range request and sends the whole file at once, as long as the size and checksum match. A part that fails is tried again on the same host only for a passing failure, as "Parts are retried" says.

#### Scenario: The host supports ranges
- **WHEN** a host answers range requests with partial content
- **THEN** the file is assembled from its parts in order and verified as a whole

#### Scenario: The host ignores ranges
- **WHEN** a host answers the first range request with the whole file, also when the download resumes after stored parts
- **THEN** any stored parts of the file are discarded, that response is used as the file and verified as a whole

#### Scenario: A part fails
- **WHEN** one part cannot be fetched (network error, error status, or a part of the wrong length) and no further try is allowed
- **THEN** the download from that host ends, the parts already stored are kept, and the next address, if there is one, is tried

### Requirement: Files are cached on the device outside the vault
Latent SHALL keep complete files in the app's own browser storage on the device, outside the vault and outside the plugin folder, so that file sync never copies them; one copy serves every vault on the device. A file already complete in the cache SHALL NOT be downloaded again. If the cache was cleared or evicted, the next use SHALL download the files again. A file being downloaded SHALL keep its stored parts in the same storage until it is complete or removed.

#### Scenario: Second use of the model
- **WHEN** the model is needed and every file is complete in the cache
- **THEN** no network request is made and the model loads from the cache

#### Scenario: Cache evicted by the system
- **WHEN** the operating system or the app cleared Latent's browser storage
- **THEN** the next use finds the files missing and downloads them again

#### Scenario: Interrupted download
- **WHEN** Obsidian closes or the download fails while a file is half downloaded
- **THEN** the cache holds no complete entry for that file, and the next download continues that file after the parts already stored

#### Scenario: Cache from an earlier version
- **WHEN** Latent starts on a device whose cache was written by the version before resumable downloads
- **THEN** the complete files in it are kept and not downloaded again

#### Scenario: Mobile
- **WHEN** the same steps run on iOS or Android
- **THEN** the behaviour is the same; the cache survives an app restart unless the system evicted it

### Requirement: The user can test the embedding model
Latent SHALL offer the command "Test the embedding model" on desktop and mobile. It downloads missing files through the same download as the settings group (with the updating progress notice), loads the model, measures it, runs the retrieval smoke test, logs the numbers and shows a summary in a notice. A second run while one is active SHALL only show a notice that a test is running.

#### Scenario: First run on a device
- **WHEN** the user runs the command and the model is not in the cache
- **THEN** the progress notice shows the megabytes received of the total until the download finished, and at the end a notice shows the number of threads (with the reason when it is one), load time, sections per second at 256 tokens and at 128 tokens, and the smoke-test score

#### Scenario: Second run
- **WHEN** the user runs the command again and the cache is complete
- **THEN** nothing is downloaded and the same measurements are shown

#### Scenario: Second run with the model already loaded
- **WHEN** the user runs the command again in the same session and the model is still loaded in the worker
- **THEN** the notice says the model was already loaded and gives the time of its first load, never a load time of 0.0 s, and the load-time criterion uses that first load's time

#### Scenario: The test cannot finish
- **WHEN** the download, the load or a measurement fails
- **THEN** a notice names the step that failed and its reason (for the download, with the failure's hint), and the log holds the details

#### Scenario: Run while running
- **WHEN** the user runs the command while a test is active
- **THEN** a notice says a test is already running and no second test starts

### Requirement: The embedding runtime never logs content
Log lines from the embedding runtime SHALL carry file names, hosts, sizes, durations, counts, statuses, failure kinds and reasons, and SHALL NOT carry the text being embedded, the smoke-test texts or any vector. Hosts SHALL be logged without path or query string, also for retried and abandoned parts.

#### Scenario: Logging a batch
- **WHEN** a batch is embedded at log level debug
- **THEN** the log line holds the number of texts, their token counts and the duration, and no text and no vector

#### Scenario: Logging a download
- **WHEN** a file is downloaded
- **THEN** the log lines name the file, the host (without path or query), the size, the duration and, for a resumed file, the byte it resumed from

#### Scenario: Logging a failed try
- **WHEN** a part fails and is tried again, or an address is abandoned
- **THEN** the warning names the file, the host (without path or query), the status or reason and the failure kind, and holds no address with a path or signature
