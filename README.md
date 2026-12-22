# Fly Sprite for Pi Roam

Private alpha 0.6.0 for Pi Roam build 202612211633 (1.10.0) and Linux x86-64 Sprites. Use a trusted Pi host and a dedicated Sprite. Don't reuse the 0.1 instance or its grants.

From the unpacked plugin directory, start a fresh Pi. No Sprite CLI or manual guest setup is required. To upgrade from 0.2–0.5, replace the plugin in the existing instance and restart Pi instead.

```sh
pi-roam plugin check .
instance=$(mktemp -d)
mkdir "$instance/plugins"
ln -s "$PWD" "$instance/plugins/roam-sprites"
env -u SPRITE_TOKEN -u SPRITES_TOKEN pi-roam server --dir "$instance"
```

Run the server under a separate account with no saved Fly or Sprite credentials. In a trusted browser on localhost or HTTPS, open **Settings → New here → Machines → Fly Sprite** as a Pi owner.

- **Attach existing**: enter the name and a short-lived Sprites token restricted to read and exec on this guest. Choose **Verify connection**.
- **Create new**: enter an unused name and a short-lived token with create, read and exec permissions. Limit it to the intended name prefix and one creation. **Create Sprite** immediately starts a billable guest with the default image and private URL. If setup fails or you close the form, check Sprites before retrying. Attach the existing guest or delete it in Sprites.

Check the returned ID and click **Make** within two minutes to add the verified machine to Pi. If the verification expires, choose **Attach existing**.

On verification and each connection, Pi checks the SHA-256 of the cached daemon in `~/.cache/pi-roam` on the guest. It uploads its bundled Linux x64 pi-env over exec only if needed. It leaves existing installations outside this cache alone.

The Pi server receives the input token and asks Sprites to narrow it to read and exec for one UUID. It saves only the resulting grant in Roam Secrets. Removal does not destroy the guest or revoke the original token. Protect the host and its backups.

To renew before or after expiry, open the machine in Settings, enter a new token for the same Sprite with a later expiry and choose **Renew access**. Only an owner can renew. Pi verifies the UUID and connection before replacing the saved grant. New connections use the replacement. Existing connections can close at their original deadline. Each grant lasts at most seven days and cannot renew itself.

Review Roam's Use and Work permissions before sharing. Either can give full shell access, including files, network and any credentials on the guest. Revoking Work blocks further worker access, not processes already started. In a new session choose the Sprite under **Choose a folder**. An open connection may keep it awake.

## Checkpoints

Open the machine in Settings as a Pi owner. With an active machine grant, Pi lists the Sprite’s checkpoints newest first. **New checkpoint** captures files and services, excluding memory. Supply a token with read and checkpoint permissions. Pi narrows it to this Sprite for up to five minutes and does not save it.

**Fork** creates a separate billable Sprite and adds it to this workspace without changing the original. Check the snapshot for secrets and services that should not run twice. The copy inherits current configuration, labels and network policy. Use a token with read and fork on the source, create permission, and read and exec on the destination. Pi saves only the new Sprite’s scoped read and exec grant. If completion is unclear, check Sprites and Machines before retrying. Verify the copy’s identity before attaching it manually. Removing a machine from Roam does not delete the Sprite.

**Restore** restarts the Sprite for everyone and discards all file and service changes since the selected checkpoint. Stop active work and save a new checkpoint first if needed. Type the Sprite name and supply a token with read, restore, services and automations permissions for this operation only. Reopen disconnected terminals afterward. If the result is uncertain, inspect the Sprite before retrying. Roam’s own session history is separate from the Sprite filesystem.

## Live checks

Use a disposable guest. Set ROAM_SPRITE and a short-lived SPRITE_TOKEN scoped to that guest with at least five minutes remaining in the test shell only. Use the installed alpha's dependencies, not npm latest. In a fresh directory with no parent node_modules:

```sh
build=${XDG_DATA_HOME:-$HOME/.local/share}/pi/install/current
ln -s "$build/node_modules" ../node_modules
PATH="$build/node/bin:$PATH" npm run test:live
```

The tests exercise real shell and file operations, reconnect, session isolation and permission revocation. No model API key is required. Destroy the disposable guest afterward.
