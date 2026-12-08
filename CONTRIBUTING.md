# Contributing

Thank you for helping improve Mac Dock. Issues and pull requests are welcome. Open an issue to discuss a large change before writing it, so the effort goes where it will be merged. Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Setup

The project has no dependencies. You need macOS and Node.js 22.13 or newer.

```sh
git clone https://github.com/klappe-pm/macdock.git
cd macdock
npm test
```

## Tests

Run `npm test` before every commit. The tests replace every system command with a fake, so they never touch your Dock, your Applications folder, Docker or macOS privacy settings. The one exception is `ditto`, which backup tests use on temporary folders. The tests start the loading page and the control panel on `127.0.0.1` with random ports, and use a temporary folder in place of your home folder for login items.

The repository includes a pre-commit configuration that runs `npm test`. `npm run doctor` is a quick way to see whether your own setup is healthy.

## Commands That Change Your Machine

Know which commands change your machine before you run them by hand:

- `plan`, `status`, `doctor`, `detect`, `ports`, `icons` and `logs` only read. `icons` and `icon` may download from unpkg.com.
- `init`, `add`, `set`, `order`, `spacer`, `group` and `groups` only write `config/projects.json`. `icon` also writes `assets/<id>/`.
- `apply` builds apps, the helper and login items, refreshes an installed Mac Dock app, and updates the Dock. `uninstall` and `remove` take them away and reset their macOS privacy permissions. `rename` sets an app aside and applies.
- `open`, `start`, `restart` and `stop` start or stop a project's service. `open` also opens its workspace.
- `ui` starts the control panel on `127.0.0.1`, which can do all of the above, and creates `config/projects.json` from the example if it is missing. `ui --install` builds the Mac Dock app and pins it. First-run setup shows until `local/setup-done` exists; delete that file to see it again.

## Guidelines

- Keep it dependency free. The tool uses Node's standard library and commands that ship with macOS.
- Add or update a test for every behavior change. New validation rules need a case that is accepted and a case that is refused.
- Do not loosen a safety check without explaining why in the pull request. See [SECURITY.md](SECURITY.md) for what the checks protect. That covers the explicit project folders, the manifest ownership check, the network exposure check and the rule that stopping only touches a project's own processes.
- The control panel lives in `scripts/ui/`: plain HTML, CSS and JavaScript with no build step and no third-party code. Keep it working under its Content Security Policy: no inline scripts, styles or event handlers.
- Keep the documentation in step with the code. A change to commands, options or messages should update `README.md`, `SECURITY.md` and the page under `site/` in the same pull request.
- Never commit `config/projects.json`, anything under `assets/` or anything under `local/`. They are ignored on purpose: they describe one person's machine.
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Pull Requests

Keep each pull request to one change, describe what it does and how you tested it, and make sure `npm test` passes. Add a line under Unreleased in [CHANGELOG.md](CHANGELOG.md) for any user-visible change.

## License

By contributing, you agree that your contributions are licensed under the MIT license in [LICENSE](LICENSE).
