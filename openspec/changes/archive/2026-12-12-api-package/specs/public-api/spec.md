## ADDED Requirements

### Requirement: Another plugin installs the package from a packed file
Latent's repository SHALL make the `obsidian-latent` package into one packed file, `obsidian-latent-<version>.tgz`, with one command from the repository root on Windows, macOS and Linux. Another plugin SHALL be able to install that file with no network, no registry and no checkout of Latent. The package SHALL declare no dependency and no peer dependency, and SHALL hold only its `package.json`, a README, the licence and the built entries with their declarations.

#### Scenario: Installed into an empty project with no network
- **GIVEN** the packed file made from Latent's repository and an empty project folder
- **WHEN** the file is installed into that folder with the network refused
- **THEN** the install succeeds, adds no other package, and `obsidian-latent` and `obsidian-latent/testing` resolve by name

#### Scenario: What the packed file holds
- **WHEN** the packed file is listed
- **THEN** it holds the package's `package.json`, the README, the licence, and the built JavaScript and declarations of both entries, and no TypeScript source, test or API report

### Requirement: The installed package is reached by name with its types
Once installed, the main entry SHALL be reached as `obsidian-latent` and the testing entry as `obsidian-latent/testing`, each as JavaScript that a bundler, an ES module and Node's `require` can load, with its own type declarations. The main entry SHALL offer `getAPI`, `whenReady`, `LATENT_API_READY_EVENT` and `isLatentError`; the testing entry SHALL offer `createFakeLatent` and `runConformance`. Each entry SHALL offer exactly the names of its API report.

#### Scenario: The main entry loads with its types
- **GIVEN** the package installed in a project
- **WHEN** a module of that project loads `obsidian-latent`, as an ES module and through Node's `require`
- **THEN** `getAPI`, `whenReady` and `isLatentError` are functions, `getAPI` on an `app` without Latent returns undefined, and a TypeScript file that uses them and the contract's types type-checks against the installed declarations

#### Scenario: The testing entry runs the conformance suite on the fake
- **GIVEN** the package installed in a project
- **WHEN** the project's test loads `obsidian-latent/testing` and runs `runConformance` against `createFakeLatent`
- **THEN** every case of the suite passes, and a TypeScript file that imports both entries type-checks

#### Scenario: The API is the same as before
- **WHEN** the API check runs after the package became packable
- **THEN** both API reports are unchanged and `apiVersion` is `1.0.0`

### Requirement: A plugin that imports only the main entry carries no test code
The packed package's main entry SHALL hold no code of the testing entry, so a plugin bundle that imports only `obsidian-latent` carries none of the fake or the conformance suite.

#### Scenario: A plugin that imports only the main entry
- **GIVEN** a plugin whose source imports `getAPI` and `isLatentError` from `obsidian-latent` and nothing from `obsidian-latent/testing`
- **WHEN** it is bundled
- **THEN** the bundle contains neither `createFakeLatent` nor `runConformance` nor any other name of the testing entry

### Requirement: The package's version follows Latent's version
The `obsidian-latent` package SHALL carry the same version as Latent's plugin (`manifest.json`), so the packed file's name says which Latent it was made from. A change that raises the plugin's version SHALL raise the package's version to the same value, and the repository's version check SHALL fail when the two differ. The package's version SHALL NOT be the API's version: `apiVersion` and the `versions` the plugin serves stay as ADR 0011 says.

#### Scenario: The versions agree
- **GIVEN** `manifest.json` at version `0.17.1`
- **WHEN** the package is packed
- **THEN** the file is named `obsidian-latent-0.17.1.tgz` and the installed package's version is `0.17.1`

#### Scenario: A bump that forgets the package
- **GIVEN** a change that sets `manifest.json`, `package.json` and `versions.json` to a new version but leaves the package at the old one
- **WHEN** the version check runs
- **THEN** it fails and names the package's version and the plugin's version
