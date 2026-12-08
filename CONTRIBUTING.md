# Contributing

Issues and pull requests are welcome.

## Working on the code

The project has no dependencies. You need macOS and Node.js 22.13 or newer.

```sh
git clone https://github.com/klappe-pm/mac-osx-dock.git
cd mac-osx-dock
npm test
```

The tests replace every system command with a fake, so they never touch your Dock, your Applications folder or Docker.

Know which commands change your machine before you run them by hand:

- `plan`, `status`, `doctor` and `logs` only read.
- `init`, `add` and `set` only write `config/projects.json`.
- `apply` builds apps and updates the Dock. `uninstall` removes them. `stop` stops a project's service.

`npm run doctor` is a quick way to see whether your own setup is healthy.

## Guidelines

- Keep it dependency free. The tool uses Node's standard library and commands that ship with macOS.
- Add or update a test for every behavior change. New validation rules need a case that is accepted and a case that is refused.
- Do not loosen a safety check without explaining why in the pull request. See [SECURITY.md](SECURITY.md) for what the checks protect. That covers the explicit project folders, the manifest ownership check, the network exposure check and the rule that stopping only touches a project's own processes.
- Keep the documentation in step with the code. A change to commands, options or messages should update `README.md`, `SECURITY.md` and the page under `site/` in the same pull request.
- Never commit `config/projects.json`, anything under `assets/` or anything under `local/`. They are ignored on purpose: they describe one person's machine.
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).
