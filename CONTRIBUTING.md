# Contributing to Fly Sprite for Pi Roam

For a bug report, include the Roam and plugin versions, the smallest steps that reproduce the problem, and what you expected. Remove tokens, sign-in URLs, private Sprite names and customer data. [Report security issues privately](SECURITY.md).

## Open a pull request

1. Branch from `main` in your fork. Keep the change focused and describe what users will notice.
2. Follow the [development setup](README.md#development). Add a regression test for a bug fix and update the docs when behavior changes.
3. Open a PR against `main`. Describe how you tested it and call out any change to machine access, billing, credentials or destructive actions.

You can contribute without a Sprites account. CI runs offline. Never put a token in a PR or run untrusted changes with production credentials. If you choose to run live tests, use a disposable Sprite and delete it afterward.

## Before merge

Keep your branch up to date with `main`, pass the GitHub Actions `check` job and resolve review conversations. GitHub requires one approving review from someone with write access. New changes dismiss stale approvals, and someone other than the last person to push must approve the latest changes. Use squash or rebase to keep history linear.
