# Changelog

## [0.6.0]

Initial alpha of the Fly Sprite machine kind for Pi Roam.

- Attach a Linux x86-64 Sprite or create one from Roam. Roam installs its `pi-env` helper automatically.
- Run commands, browse files and open terminals on the Sprite. Renew access without replacing the machine.
- Save a checkpoint, restore the original Sprite or fork a separate machine from a checkpoint.
- Keep a time-limited read and exec grant for each Sprite in Roam Secrets. Workers never receive the API token.
