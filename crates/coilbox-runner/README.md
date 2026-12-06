# coilbox-runner

A replay runner is a program you leave running on a spare computer. It asks the coilbox hub for a replay that has no analysis or track yet, plays it back in the engine with no window, and sends the results to the hub. It then asks for the next one.

It does the same thing the analyse button in Coilbox does. The hub checks what it sends with the same rules it uses for a player's results.

It runs on Linux, on x86_64 and arm64 machines. It needs no browser, no screen and no Coilbox install.

## What it does with each replay

1. Asks the hub for a replay.
2. Downloads the replay and checks it is the file the hub described.
3. Downloads the engine, game and map the replay needs, if it does not have them already.
4. Plays the replay back with Coilbox's replay logger and recorder.
5. Checks the playback reproduced the match.
6. Works out the match stats file from the log and the track.
7. Sends the log, waits for the hub to check it, then sends the track, then the match stats file.
8. Tells the hub it has finished, or why it could not.

A replay whose stats file cannot be worked out, because Coilbox counts its units differently from the log, still gets its log and track. The hub can ask a runner for its stats file later. If the hub refuses a stats file, the runner tells the hub the replay failed.

Some replays need only a new stats file, such as after Coilbox changes how the file is worked out. The hub already has their log and track, so the runner needs no engine, game or map for them, and the work takes seconds:

1. Fetches the hub's copy of the log.
2. Downloads the track and checks it is the file the hub described.
3. Works out the match stats file from the two.
4. Sends the stats file and tells the hub it has finished.

The hub's copy of the log has no unit types, so the runner reads them from the track. A track made by a recorder older than version 6 has none, and the runner tells the hub the track is unusable. The hub then asks for a new track first. The track is kept in the claim's working folder and deleted when the claim ends.

Your `games` and `engines` limits apply to these replays too, as the hub chooses them.

While it works on a replay, it tells the hub it is still working every third of the claim's lease, which is every 5 minutes at the hub's current setting. If it stops, the hub gives the replay to another runner.

## Write the config file

The config file is in TOML. For example, `/etc/coilbox-runner.toml`:

```toml
hub = "https://hub.coilbox.org"
runner = "attic-1"
work_dir = "/var/lib/coilbox-runner"

[limits]
games = { only = ["Beyond All Reason"] }
max_duration = 3600
max_players = 8
max_content_gb = 40
```

| Setting | What it does |
|---|---|
| `hub` | The hub's address. |
| `runner` | A name for this computer, 1 to 100 characters. The hub remembers failures by your account and this name. |
| `key` | Optional. A key made on your account page, or an autohost key. Leave it out when you use `login`. The `COILBOX_RUNNER_KEY` environment variable is safer, and wins when both are set. |
| `work_dir` | Where the runner keeps engines, games, maps, its working files and the key `login` saves. |

Everything under `[limits]` is optional:

| Limit | What it does |
|---|---|
| `games` | `{ only = [...] }` takes only these games, and `{ except = [...] }` takes all but these. Use the game's name without its version, such as `"Beyond All Reason"`. |
| `engines` | The same, for engine versions, such as `"2025.06.21"`. |
| `max_duration` | The longest match to take, in game seconds. |
| `max_players` | The most players and AIs in a match, not counting spectators. |
| `max_content_gb` | How many gigabytes the engines, games and maps may take. Leave it out for no limit. |

Each list holds 1 to 100 names, and each name is 1 to 255 characters.

## Get a runner key

Run `login` on the runner's computer, as the user the runner will run as. For a systemd service that is the service's user:

```sh
sudo -u coilbox-runner coilbox-runner login --config /etc/coilbox-runner.toml
```

That user must be able to write to `work_dir`. To make a user and its folder:

```sh
sudo useradd --system --create-home --home-dir /var/lib/coilbox-runner coilbox-runner
```

`login` prints a web address and a code:

```
To add this runner to your hub account:

  1. Open https://hub.coilbox.org/add-runner
  2. Type the code WDJB-MJHT

Waiting for you to approve attic-1. The code lasts 15 minutes.
```

Open the address on any device, sign in to the hub, type the code and approve the runner. The runner gets its key from the hub and saves it in a file named `key` in `work_dir`. Only the user that ran `login` can read the file. The runner never prints the key, and never deletes the file when it clears space.

`login` stops with a message when:

- you refuse the runner on the hub.
- the code runs out. Run `login` again.
- the hub says the runner is too old. Download the latest release.
- the config file has a mistake.

If it cannot reach the hub while it waits, it keeps trying until the code runs out.

Give each computer its own key. Run `login` again to replace a key. You can delete a key on your account page, and the runner using it stops working.

Everything a runner sends counts as sent by your account.

### Make a key on your account page instead

Use this for a computer where you cannot run `login`.

1. Sign in to the hub.
2. Go to your account page and find "Replay runner keys".
3. Type a name for the computer and select "Make a key".
4. Copy the key. It starts `cbrn_` and the hub shows it only once.

Give the runner the key in the `COILBOX_RUNNER_KEY` environment variable, or as `key` in the config file.

If you run a SPADS autohost, the autohost key you already have (`cbah_...`) works too. Give it to the runner the same way.

### Which key the runner uses

`run` and `check` use the first key they find, in this order:

1. The `COILBOX_RUNNER_KEY` environment variable.
2. `key` in the config file.
3. The key `login` saved.

## Check the config

Check the file before you start the runner:

```sh
coilbox-runner check --config /etc/coilbox-runner.toml
```

It prints what the runner will send to the hub and stops. It says whether it found a key, and never prints the key. A mistake in the file stops it with a message that names the setting.

## Check the machine can play replays

Before you run it for the hub, play one replay you already have:

```sh
coilbox-runner analyse --config /etc/coilbox-runner.toml match.sdfz
```

This needs no key and sends nothing to the hub. It downloads what the replay needs, plays it back and prints one JSON object:

| Field | What it is |
|---|---|
| `status` | `reproduced`, or `failed` with a `reason` and `detail`. |
| `disagreements` | How many figures the playback and the replay disagree on. |
| `exit` | How the engine stopped. |
| `wall_seconds` | How long the playback took. |
| `match_seconds` | How long the match was. |
| `engine_peak_memory_bytes` | The most memory the engine used. |
| `scratch_peak_bytes` | The most disk the playback's working folder used. |
| `track_bytes` | The size of the track it made. |
| `stats_bytes` | The size of the match stats file it made, or `null` if it could not make one. |

If `status` is not `reproduced`, the runner would fail replays like this one. Tell us on the issue tracker with the JSON it printed.

## Run it

```sh
coilbox-runner run --config /etc/coilbox-runner.toml
```

With no key anywhere, it stops and tells you to run `login`.

Add `--once` to take one replay and stop.

It writes one line for each step to the standard error, with the time and the claim it is working on.

To stop it, send it `SIGINT` (Ctrl+C) or `SIGTERM`. It stops the engine, deletes its working files and exits. It does not report the replay as failed, so the hub gives it to another runner later.

### As a systemd service

Make `/etc/systemd/system/coilbox-runner.service`:

```ini
[Unit]
Description=coilbox replay runner
Wants=network-online.target
After=network-online.target

[Service]
User=coilbox-runner
ExecStart=/usr/local/bin/coilbox-runner run --config /etc/coilbox-runner.toml
Restart=on-failure
RestartSec=5min

[Install]
WantedBy=multi-user.target
```

The 5 minute restart wait is a suggestion. It stops a runner that the hub has refused from asking again and again.

The service finds the key `login` saved, as long as you ran `login` as the `coilbox-runner` user. If you made a key on your account page instead, put it in a file only root can read, such as `/etc/coilbox-runner.env`:

```sh
COILBOX_RUNNER_KEY=cbrn_...
```

Then add `EnvironmentFile=/etc/coilbox-runner.env` under `[Service]`.

Start it and follow what it does:

```sh
sudo systemctl enable --now coilbox-runner
journalctl -u coilbox-runner -f
```

The `coilbox-runner` user must be able to write to `work_dir`.

## When it stops by itself

The runner exits with an error, and does not ask again, when:

- the hub says the runner is too old. Download the latest release.
- it has no key. Run `login`.
- the hub refuses the key. Check the key on your account page, or run `login` again.
- the config file has a mistake.

When it cannot reach the hub, it waits and tries again. It waits 30 seconds at first, and longer each time, up to 15 minutes.

## What it downloads and where

Everything goes under `work_dir`:

| Folder | What is in it |
|---|---|
| `content/engine/<version>/` | Engine builds, from RecoilEngine's GitHub releases or the hub. |
| `content/packages/` and `content/pool/` | Games from rapid. Beyond All Reason comes from its own server, and other games from `repos.springrts.com`. |
| `content/games/` | Games from springfiles, when rapid does not have them. |
| `content/maps/` | Maps from the hub, springfiles or maps.evolutionrts.info. |
| `scratch/` | One folder for the replay being played. The runner deletes it when it finishes with the replay, and deletes anything left there when it starts. |
| `content-usage.json` | When each engine, game and map was last used. |
| `key` | The key `login` saved. The runner never deletes it. |

The runner checks every download against the size and hash its source gives, when the source gives one.

## Disk use

Engines, games and maps are kept for the next replay. The runner downloads a new version of a game each time a replay needs one. Rapid games share files between versions, so a second version of a game takes less than the first.

Set `max_content_gb` to limit this. After each replay, if the content folder is over the limit, the runner deletes the engine, game or map it used least recently, until it is under. It never deletes what the replay it just played used, so one replay's engine, game and map can still take more than the limit.

The `scratch` folder is extra. It holds one replay, its recording and its track while the runner works on it. Run `analyse` to see how large it gets.

## Releases

Each release is tagged `runner-v<version>` on the Coilbox repository, with a `coilbox-runner_<version>_<platform>.tar.gz` for `amd64-linux` and `arm64-linux`. The archive holds the program and this file.
