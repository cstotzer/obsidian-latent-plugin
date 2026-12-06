# Spec Delta: embedding-model

## ADDED Requirements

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

## MODIFIED Requirements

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
