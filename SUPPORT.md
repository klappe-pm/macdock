# Support

This page says where to get help with Mac Dock and where to file what. Mac Dock is maintained in the open on GitHub and has no private support channel. Every question and report goes through the repository, where the next person with the same problem can find it.

## Before You Ask

- Run `npm run doctor`. It checks this machine and every project, and says in plain words what to fix.
- Read [Troubleshooting](README.md#troubleshooting) in the README, and run `macdock logs` (or `macdock logs ID`) to see what the launchers did.
- Check the [changelog](CHANGELOG.md) for what has changed.
- Search the existing [issues](https://github.com/klappe-pm/macdock/issues), open and closed.

## Where to File

| What you have | Where it goes |
|---|---|
| A bug: Mac Dock did something other than what the README says | A [new issue](https://github.com/klappe-pm/macdock/issues/new) with the command you ran, what you expected, what happened, and your macOS and Node.js versions |
| A question about using Mac Dock | A [new issue](https://github.com/klappe-pm/macdock/issues/new) with what you are trying to do and what you tried |
| A request for a feature | A [new issue](https://github.com/klappe-pm/macdock/issues/new) describing the need before any code; see [CONTRIBUTING.md](CONTRIBUTING.md) |
| A suspected security vulnerability | A private report as described in [SECURITY.md](SECURITY.md); never a public issue |
| A mistake or gap in the documentation | A [new issue](https://github.com/klappe-pm/macdock/issues/new), or a pull request against the page |

## What to Include

Paste command output as text inside a code fence rather than as a screenshot. Remove anything that looks like a credential before posting. The relevant part of `config/projects.json` helps most, with private paths and names removed. Service output in `local/logs/` is whatever your service printed, so check it before you share it.
