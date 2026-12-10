# embedding-model Specification

## Purpose

Turns text into vectors on the user's device, desktop and mobile: it brings the embedding model and its runtime onto the device once, verified and cached, runs the model in the background without blocking Obsidian, and lets the user test the model's speed and retrieval quality on their device.

## Requirements

### Requirement: Model files are pinned
Latent SHALL know every file the default model and its runtime need (the model, its tokenizer and configuration files, and the ONNX Runtime WebAssembly binary) by name, exact size in bytes and SHA-256 checksum, and by the ordered list of addresses it may fetch each file from. The default model is `granite-embedding-97m-multilingual-r2` (int8), producing 384-dimension vectors.

#### Scenario: The default model's files are known
- **WHEN** Latent needs the default model
- **THEN** it looks for exactly the pinned model, tokenizer and configuration files and the runtime binary of the runtime version it was built with, each with its pinned size and checksum

#### Scenario: The runtime binary matches the runtime code
- **WHEN** Latent is built with a given ONNX Runtime version
- **THEN** the pinned `.wasm` file is the exact build that version's code expects, and a build whose pinned checksum differs from the installed runtime's `.wasm` fails its tests

### Requirement: Files are fetched only through Obsidian's network stack
Latent SHALL fetch model and runtime files only through Obsidian's own request function, on desktop and on mobile, so that the operating system's proxy settings and certificate store apply (including a company's TLS-inspecting root certificate). It SHALL NOT use another HTTP client, and the embedding runtime SHALL NOT contact the network itself.

#### Scenario: Download behind a TLS-inspecting company proxy
- **WHEN** the device reaches the internet only through a proxy that re-signs TLS with a company root certificate trusted by the operating system
- **THEN** the download succeeds the same way it does without the proxy

#### Scenario: The runtime tries to fetch a file
- **WHEN** the embedding runtime attempts any network request while loading or running the model
- **THEN** the request is refused without reaching the network, the attempt is logged with the host it targeted, and loading continues from the cached files or fails with an error naming the missing file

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

### Requirement: Files are verified before use
Latent SHALL check each downloaded file's size and SHA-256 checksum against the pinned values before storing it as complete. A file that does not match SHALL be discarded and never loaded.

#### Scenario: Checksum matches
- **WHEN** a downloaded file has the pinned size and checksum
- **THEN** it is stored as complete in the cache

#### Scenario: Content was altered on the way
- **WHEN** a downloaded file's checksum differs from the pinned checksum (for example, a proxy replaced it)
- **THEN** the file is discarded, the mismatch is logged with the expected and actual checksum and the host, and the next address, if there is one, is tried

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

### Requirement: Embeddings are computed in the background
Latent SHALL compute embeddings in a background worker, so that Obsidian's interface stays responsive while the model loads and runs. The worker SHALL start on the first request, not when the plugin loads, and SHALL stop when the plugin unloads.

#### Scenario: Plugin loads
- **WHEN** Latent loads and nothing has asked for an embedding
- **THEN** no worker is started and no model file is read

#### Scenario: First request
- **WHEN** the first embedding is requested
- **THEN** the worker starts, loads the model from the cache, and answers the request

#### Scenario: Plugin unloads during a request
- **WHEN** Latent unloads while an embedding request is pending
- **THEN** the worker stops and the pending request fails with an error that says the plugin unloaded

### Requirement: Text becomes normalized vectors
Given a batch of texts, Latent SHALL return one vector per text, in the same order, each of the model's dimension (384 for the default model) and of unit length, using the model's own pooling. Text longer than 512 tokens SHALL be cut to its first 512 tokens. The default model needs no query or passage prefix.

#### Scenario: A batch of texts
- **WHEN** a batch of 8 texts is embedded
- **THEN** 8 vectors of 384 numbers come back in the order of the texts, each with a length of 1 (within 0.001)

#### Scenario: A long text
- **WHEN** a text of more than 512 tokens is embedded
- **THEN** its vector is computed from its first 512 tokens, and the call does not fail

### Requirement: Runtime failures reach the caller
A crash of the worker, a load that does not finish within its time limit, or a batch that does not finish within its time limit SHALL fail the pending request with an error naming what failed; it SHALL NOT leave a request waiting forever or surface as an unhandled error. The next request SHALL start a new worker.

#### Scenario: The worker crashes
- **WHEN** the worker stops unexpectedly (for example, out of memory) while requests are pending
- **THEN** every pending request fails with an error saying the embedding worker stopped, and the failure is logged

#### Scenario: A batch hangs
- **WHEN** a batch takes longer than its time limit
- **THEN** the worker is stopped, the request fails with a timeout error, and the next request starts a new worker

#### Scenario: The device cannot run the runtime
- **WHEN** the device's WebAssembly does not support what the runtime needs (for example, SIMD)
- **THEN** loading fails with an error that says so, not a generic crash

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

### Requirement: The self-test measures speed
The self-test SHALL report, for the device it runs on: the platform, the number of threads the runtime used and, when it is one, the reason, the time to load the model, the time of the first batch and of the following batches, the time per section and the sections per second for sections of 256 tokens. It SHALL also report the sections per second for sections of 128 tokens, for information; the go criteria use the 256-token number only.

#### Scenario: Measurements are reported
- **WHEN** the self-test finishes
- **THEN** the log has one line with the platform, the thread count and its reason, load time, per-batch times, time per section, sections per second at 256 tokens and sections per second at 128 tokens, and the notice shows the thread count, load time and both speeds

#### Scenario: The 128-token number does not decide
- **WHEN** the speed at 128 tokens meets 5 sections per second but the speed at 256 tokens does not
- **THEN** the speed criterion is reported as missed with the 256-token value

### Requirement: The self-test checks retrieval quality
The self-test SHALL embed a fixed set of German and English sections, taken from or translated from the dev vault, and 10 fixed queries (5 German, 5 English), each with one expected section among them, rank the sections for each query by similarity, and count the queries whose expected section is among the top 3. The set ships with the plugin.

#### Scenario: Smoke test scored
- **WHEN** the self-test runs the smoke test
- **THEN** it reports how many of the 10 queries had their expected section in the top 3, and the rank of the expected section for each query by its id, never the query or section text

#### Scenario: No vault needed
- **WHEN** the self-test runs on a phone whose vault does not contain the dev vault's notes
- **THEN** the smoke test runs the same, from the set that ships with the plugin

### Requirement: The self-test states the go criteria
The self-test SHALL compare its results with the go criteria for the model and say for each whether it was met: the model loads in under 20 seconds, it embeds at least 5 sections per second at 256 tokens, and at least 8 of 10 smoke-test queries rank their expected section in the top 3. A run that crashes does not meet the criteria.

#### Scenario: All criteria met
- **WHEN** load time, speed and smoke-test score all meet the criteria
- **THEN** the notice and the log say the go criteria are met on this device

#### Scenario: A criterion missed
- **WHEN** at least one criterion is not met
- **THEN** the notice and the log name each missed criterion with the measured value and the limit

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

### Requirement: Embeddings use several threads where the device allows
Latent SHALL run the embedding runtime on several threads when the device supports shared memory and multi-threaded WebAssembly, and on one thread otherwise. The number of threads SHALL be chosen automatically from the device's logical cores, bounded so that the rest of Obsidian keeps processor time; there is no setting. Running on several threads SHALL need no other download, file or network call than running on one. Every thread SHALL end when the background worker stops.

#### Scenario: A desktop that supports threads
- **WHEN** the model loads on a device where shared memory and multi-threaded WebAssembly are available and that has several cores
- **THEN** the runtime uses several threads, and the log records the thread count, the number of logical cores, whether shared memory is available and whether the page is cross-origin isolated

#### Scenario: No shared memory
- **WHEN** the model loads on a device without shared memory (for example, a phone's webview that is not cross-origin isolated)
- **THEN** the runtime uses one thread, loads and embeds as it does without this feature, and the log records the reason

#### Scenario: Few cores
- **WHEN** the device reports too few logical cores to spare a second thread, or reports none
- **THEN** the runtime uses one thread and the log records the reason

#### Scenario: Threads fail to start
- **WHEN** threads were chosen but the runtime reports that it cannot start its threads, or falls back to one thread on its own
- **THEN** the model loads on one thread, a warning in the log says that threads fell back and why, and the request does not fail for that reason alone

#### Scenario: Thread start hangs
- **WHEN** threads were chosen and starting them does not finish
- **THEN** the load ends within the existing time limit for loading the model with an error, the worker and its threads are stopped, and the load is not retried; the next request starts afresh

#### Scenario: Mobile
- **WHEN** the model loads on iOS or Android
- **THEN** threads are used only if the device passes the same checks; otherwise one thread is used, and loading, embedding and the cache behave exactly as on one thread on desktop

#### Scenario: Plugin unloads with threads running
- **WHEN** Latent unloads, or the worker is stopped after a crash or a time limit, while the runtime runs on several threads
- **THEN** the worker and all its threads stop, and no thread keeps running

#### Scenario: Threads do not reach the network
- **WHEN** the runtime starts its threads
- **THEN** no thread fetches a file or contacts the network; they use the runtime binary already loaded from the cache

#### Scenario: Runtime messages go to the log
- **WHEN** the embedding runtime itself writes a warning or an error while loading or running
- **THEN** the message appears in Latent's log under the embedding-model source, without any text being embedded

### Requirement: Vectors do not depend on the thread count
The vector Latent returns for a text SHALL be the same, within numerical noise, whether the runtime ran on one thread or on several, so that an index built on one device can be queried on another.

#### Scenario: One thread and several threads
- **WHEN** the same texts are embedded with the default model on one thread and on several threads
- **THEN** each text's two vectors point in the same direction (cosine similarity within a pinned tolerance of 1)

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

### Requirement: Mirror endpoints are tried first
Latent SHALL offer two text settings, default empty: "Hugging Face endpoint" (Hugging Face's layout, for the model, tokenizer and configuration files) and "Runtime file endpoint" (jsDelivr's layout, for the runtime binary). A usable endpoint SHALL give each file it serves an address at the upstream path, tried before the upstream address, which stays next. An empty one SHALL change nothing; a change SHALL apply from the next download.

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

### Requirement: Each model carries its relevance thresholds
Every model Latent knows SHALL carry, with its pinned files, the thresholds that decide which hits are close enough for it: a floor for similarity to a query, a narrow band below the floor, a drop from the best hit for a query, and a drop from the best neighbour of a note or section. The thresholds SHALL be measured on that model; a model without them SHALL NOT be offered.

#### Scenario: The default model's thresholds
- **WHEN** Latent's tests check the catalog
- **THEN** every model entry has all four thresholds, each between 0 and 1, with the band and both drops smaller than the floor, and a test fails for an entry without them

#### Scenario: A new model brings its own thresholds
- **GIVEN** a later Latent pins a different embedding model
- **WHEN** a search runs with that model
- **THEN** the cutoff uses that model's thresholds, and "Result cutoff" keeps its four steps without any number shown to the user
