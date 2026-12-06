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
Latent SHALL try a file's pinned addresses in their pinned order. For the default model each file has one address, its upstream source pinned to an exact revision (Hugging Face at a pinned commit for the model, tokenizer and configuration files; jsDelivr at the exact runtime version for the runtime binary); Latent hosts no copy of its own. An address that fails for any reason is abandoned for that file, and the next address, if there is one, is tried from the start.

#### Scenario: The file's address answers
- **WHEN** a file is missing from the cache and its first address delivers it with the pinned size and checksum
- **THEN** the file is downloaded from that address and no later address is contacted for it

#### Scenario: An address fails and another follows
- **WHEN** a file has more than one address and an address cannot be reached, answers with an error status, or delivers content whose checksum does not match
- **THEN** Latent downloads the file from the next address instead and logs why the failed address was abandoned

#### Scenario: Every address fails
- **WHEN** no address delivers a file with the pinned size and checksum
- **THEN** the download of that file fails with an error that names the file and, for each address, its host and the reason it failed (unreachable, HTTP status, wrong size, checksum mismatch), and nothing of that file stays in the cache

### Requirement: Large files are downloaded in parts
Latent SHALL download a file in consecutive byte ranges, parts of a bounded size, and SHALL accept a host that ignores the range request and sends the whole file at once, as long as the size and checksum match. A part that fails ends the download from that host; there is no retry of the same host.

#### Scenario: The host supports ranges
- **WHEN** a host answers range requests with partial content
- **THEN** the file is assembled from its parts in order and verified as a whole

#### Scenario: The host ignores ranges
- **WHEN** a host answers the first range request with the whole file
- **THEN** that response is used as the file and verified as a whole

#### Scenario: A part fails
- **WHEN** one part cannot be fetched (network error, error status, or a part of the wrong length)
- **THEN** the download from that host ends, its partial data is discarded, and the next address, if there is one, is tried

### Requirement: Files are verified before use
Latent SHALL check each downloaded file's size and SHA-256 checksum against the pinned values before storing it as complete. A file that does not match SHALL be discarded and never loaded.

#### Scenario: Checksum matches
- **WHEN** a downloaded file has the pinned size and checksum
- **THEN** it is stored as complete in the cache

#### Scenario: Content was altered on the way
- **WHEN** a downloaded file's checksum differs from the pinned checksum (for example, a proxy replaced it)
- **THEN** the file is discarded, the mismatch is logged with the expected and actual checksum and the host, and the next address, if there is one, is tried

### Requirement: Files are cached on the device outside the vault
Latent SHALL keep complete files in the app's own browser storage on the device, outside the vault and outside the plugin folder, so that file sync never copies them; one copy serves every vault on the device. A file already complete in the cache SHALL NOT be downloaded again. If the cache was cleared or evicted, the next use SHALL download the files again.

#### Scenario: Second use of the model
- **WHEN** the model is needed and every file is complete in the cache
- **THEN** no network request is made and the model loads from the cache

#### Scenario: Cache evicted by the system
- **WHEN** the operating system or the app cleared Latent's browser storage
- **THEN** the next use finds the files missing and downloads them again

#### Scenario: Interrupted download
- **WHEN** Obsidian closes or the download fails while a file is half downloaded
- **THEN** the cache holds no complete entry for that file, and the next use starts that file from the beginning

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
Latent SHALL offer the command "Test the embedding model" on desktop and mobile. It downloads missing files (with a notice when the download starts and when it ends), loads the model, measures it, runs the retrieval smoke test, logs the numbers and shows a summary in a notice. A second run while one is active SHALL only show a notice that a test is running.

#### Scenario: First run on a device
- **WHEN** the user runs the command and the model is not in the cache
- **THEN** a notice says the model is being downloaded with its total size, a second notice says when the download finished, and at the end a notice shows the number of threads (with the reason when it is one), load time, sections per second at 256 tokens and at 128 tokens, and the smoke-test score

#### Scenario: Second run
- **WHEN** the user runs the command again and the cache is complete
- **THEN** nothing is downloaded and the same measurements are shown

#### Scenario: The test cannot finish
- **WHEN** the download, the load or a measurement fails
- **THEN** a notice names the step that failed and its reason, and the log holds the details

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
Log lines from the embedding runtime SHALL carry file names, hosts, sizes, durations, counts, statuses and reasons, and SHALL NOT carry the text being embedded, the smoke-test texts or any vector. Hosts SHALL be logged without query strings.

#### Scenario: Logging a batch
- **WHEN** a batch is embedded at log level debug
- **THEN** the log line holds the number of texts, their token counts and the duration, and no text and no vector

#### Scenario: Logging a download
- **WHEN** a file is downloaded
- **THEN** the log lines name the file, the host (without path or query), the size and the duration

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
