# Team Macs as iOS runners

The organization has 5 macOS runners on GitHub for all its repositories, and an iOS run takes one for about
40 min. A team Mac that is plugged in builds iOS runs on master instead, at no cost.

## How it works

- **The Mac** (`mac-setup.sh`): a self-hosted runner with the labels `td-mac` and `td-mac-<name>` in `~/ci-runner`.
  - `job-guard.sh` (the runner's job-started hook) lets only `push` to master, `workflow_dispatch` and `schedule`
    of this repository run. The repository is public: a job from a pull request (a fork's code) never runs on a
    person's Mac.
  - `gate.sh` (launchd, every 2 min) runs the runner only on AC power, with at least 15% free memory and Xcode with an iOS
    simulator. It never
    stops the runner while a job runs.
- **The server** (`status.sh`, a systemd user timer from `setup.sh`, every 2 min) sets the label
  `mac-runner:ready` on the merge queue's status issue (#975) while a `td-mac` runner is online and idle.
- **ios.yml**: a short `pick` job reads that label (no secret) and runs the build on `td-mac`, else on GitHub's
  `macos-26`. The label can be up to 2 min old: a run can then wait for the Mac to finish its job.

Only iOS builds use the Macs. mac-update, Cua Driver and the signed releases install into `/Applications` or need
the signing keys: they stay on GitHub's runners.

## Set up

- Server (once, as the user whose gh login runs the merge queue): a fine-grained token for this repository only,
  Administration read and write, in the key store as `GH_RUNNER_ADMIN_TOKEN`; then `scripts/mac-runners/setup.sh`.
- Each Mac: Xcode with the iOS simulator (`sudo xcodebuild -license accept`, `xcodebuild -downloadPlatform iOS`)
  and Homebrew. Then run `scripts/mac-runners/mac-setup.sh <name> <tailnet-ip>` on the Mac with a registration
  token on stdin (`gh api -X POST repos/taskdeskdev/taskdesk/actions/runners/registration-token --jq .token` with
  `GH_RUNNER_ADMIN_TOKEN`; it is valid for one hour).
- Remove a Mac: `cd ~/ci-runner && ./svc.sh uninstall && ./config.sh remove --token <removal token>`, and unload
  `~/Library/LaunchAgents/dev.taskdesk.ci-runner-gate.plist`.
