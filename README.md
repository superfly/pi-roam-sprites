# Fly Sprite for Pi Roam

Run a [Pi Roam](https://earendil.com/posts/pi-roam/) session on a persistent [Fly.io Sprite](https://docs.fly.io/sprites/). Choose **Fly Sprite** as the machine for your project, and Roam reads files, runs commands and opens terminals there. Your Roam server stays where it is.

For example, save a checkpoint before a dependency upgrade. Fork it to try a different approach in another session while the original Sprite keeps running.

![Roam lists the original Sprite and its fork as separate machines, alongside the checkpoint controls.](docs/fork.png)

**Alpha · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE)**

This plugin uses Roam’s machine API. For the Pi coding agent CLI, use [superfly/pi-sprites](https://github.com/superfly/pi-sprites) instead.

## Install from GitHub

You need a running Pi Roam server, owner access, and a [Sprites](https://sprites.dev/) account. This alpha supports Linux x86-64 Sprites. You don’t need the Sprite CLI or a separate `pi-env` installation.

Run this on the Roam host. If the repository is internal, Git on that host needs authenticated read access.

```sh
pi-roam plugin install https://github.com/superfly/pi-roam-sprites.git
```

Review the installation prompt, then run `pi-roam plugin list` to confirm that `fly.sprites` is on. For a named Pi, add `--pi <name>` to both commands.

### Install from a local folder instead

From a local checkout or unpacked source archive, run:

```sh
pi-roam plugin check .
pi-roam plugin install "$PWD"
pi-roam plugin list
```

Keep the folder in place: Roam loads the plugin from it. To update, replace the source in that folder, review pending changes in **Plugins**, then choose **Apply**.

## Run your first session

1. Open Roam over HTTPS or localhost. As a Pi owner, select **Settings → New here → Machines → Fly Sprite**.
2. Choose **Attach existing**, enter a Sprite name and a short-lived [API token](#token-permissions), then select **Verify connection**. To start fresh, choose **Create new**, enter an unused name and a token, then select **Create Sprite**.
3. Check the Sprite ID and select **Make** within two minutes. If verification expires, use **Attach existing** to verify again.
4. Start a session, select **Choose a folder**, and pick a folder on the Sprite. Ask the agent to run `hostname` and `pwd` to confirm the machine and working directory.

Roam checks the cached `pi-env` helper on each connection and uploads its own copy to `~/.cache/pi-roam` on the Sprite if the file is missing or its checksum differs.

> **Billing:** Creating or forking starts a separate billable Sprite. An open connection can keep it awake. If a request times out, check the Sprites dashboard and Roam’s machine list before retrying. To delete a Sprite, use the dashboard. Closing the dialog or removing the machine from Roam leaves the Sprite intact.

## Manage checkpoints

Open **Settings → Machines** and select the Sprite. With active access, owners see the newest checkpoint first.

| Action | Effect |
| --- | --- |
| **New checkpoint** | Save files and service definitions. Running processes and memory are excluded. |
| **Fork** | Create a new Sprite from a checkpoint and add it to this workspace. The original stays unchanged. Review copied secrets and services that could run twice. The copy inherits the current configuration, labels and network policy. |
| **Restore** | Restart the original Sprite for everyone and discard file and service changes since the checkpoint. Save any work you need first, then type the Sprite name to confirm. Reopen disconnected terminals afterward. Roam’s session history stays intact. |

## Token permissions

Use the narrowest short-lived Sprites API token that covers the operation. Enter it in machine settings, never in a chat or the project’s files.

| Operation | Required permissions |
| --- | --- |
| Attach or renew | `read`, `exec` on the Sprite |
| Create | `create`, plus `read`, `exec` on the new Sprite. Restrict the name prefix and creation count when possible. |
| Save a checkpoint | `read`, `checkpoint` on the Sprite |
| Fork | `read`, `fork` on the source, `create`, and `read`, `exec` on the copy |
| Restore | `read`, `restore`, `services`, `automations` on the Sprite |

The server asks Sprites for a narrower token and stores only `read` and `exec` access for one Sprite UUID in Roam Secrets. The grant expires within seven days, or sooner if the original token expires first. Workers receive a connection to the Sprite without the token. Roam does not save the supplied token or checkpoint management permissions.

To **renew access**, open the machine’s settings, enter a token for the same Sprite with a later expiry and select **Renew access**. Only new connections use the replacement. Recreating a Sprite with the same name gives it a different UUID, so attach it as a new machine.

**Treat machine access as shell access.** People with **Use** and agents with **Work** can access files, network services and credentials on the Sprite. Use a dedicated Sprite and a trusted Roam host with no ambient Fly credentials. Revoking **Work** blocks further worker access but does not undo commands already run. Removing a machine does not revoke the original token.

## Development

Use Node.js 26.15.1 or newer and npm. The plugin runs from TypeScript source. CI uses the published Roam 1.11.0 SDK. The plugin also works with the Roam 1.10.0 alpha build `202612211633`.

```sh
npm ci --ignore-scripts
npm run check
npm test
```

`npm run check` runs TypeScript and Roam’s plugin checker. `npm test` runs offline tests for creation, checkpoint identity, cancellation, output flow control and shutdown. [CI](.github/workflows/ci.yml) also checks that the package, lockfile, plugin manifest and changelog agree on the version. It needs no credentials.

For a live test, set `ROAM_SPRITE` to a disposable Sprite’s name and `SPRITE_TOKEN` to a token with `read` and `exec` on that Sprite and at least five minutes remaining. Set these in the test shell only, then run `npm run test:live`. The suite runs commands, writes files and checks reconnects, renewal and permission revocation. It needs no model API key. Destroy the test Sprite afterward.
