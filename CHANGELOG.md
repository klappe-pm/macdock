# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Added

- A Dock launcher per project, of four kinds: a Node service (`process`), a Docker Compose project (`compose`), a static HTML file (`file`) and a web address (`url`).
- A launcher that starts only its own service, waits for it to answer, and opens a loading page while it starts. A service that is already running is reused.
- Attached and detached lifecycles. An attached service stays open in the Dock while it runs, and Quit stops it. A detached service keeps running after its app exits.
- Workspaces: the project's page, GitHub, Vercel and Supabase pages, a terminal in the repository, an editor and other apps, each in a chosen window position and display.
- A command line (`macdock`) with `init`, `plan`, `apply`, `add`, `detect`, `status`, `doctor`, `logs`, `ports`, `stop`, `uninstall` and related commands, and an `npm run` shortcut for the common ones.
- A browser control panel (`macdock ui`) with first-run setup, listening only on `127.0.0.1` and locked to the user.
- Icons from Lucide, from a project's initial, or from your own artwork.
- Safety checks: explicit project folders, a configuration only its owner can change, a clean environment for services, refusal of services that listen on the network unless allowed, and a Dock editor that touches only its own tiles.
