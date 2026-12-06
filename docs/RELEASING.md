# Versions, releases and the public repository

Taskdesk is developed here, in the public repository (`linedesk/taskdesk-oss`): every change of the maintainers and of contributors is a pull request on this repository, and every commit is public the moment it is pushed. Until December 2026 the maintainers worked in a private repository and exported to this one; that repository is archived and read only. A release (a version tag) needs the owner's OK.

## Versions

- Semantic versions, tagged `vX.Y.Z` on `master` (`v0.3.0`, `v0.3.1`). No pre-release tags on the stable channel (`v0.4.0-rc1` is ignored by updates).
- While Taskdesk is `0.x`, a minor version (`0.3` → `0.4`) may change setup steps or data; a patch version (`0.3.0` → `0.3.1`) only fixes things.
- `version` in `package.json` is the version; `MARKETING_VERSION` in `ios/project.yml` follows it when the iPhone app changed.
- [CHANGELOG.md](../CHANGELOG.md): every release gets a section with what changed for the person who uses Taskdesk. Changes that are merged but not released go under "Unreleased".

## Update channels

Every install updates itself (Mac: the launchd job `dev.taskdesk.update` every 5 minutes; server: `update-server.sh`). The channel decides to what:

| Channel | Installs | Default for |
| --- | --- | --- |
| `stable` | the newest release tag `vX.Y.Z` that is on `master` | new installs from the public repository |
| `trunk` | the newest commit of `master`: every merge within minutes | the maintainers' installs (their channel file says `trunk`; a local, untracked `scripts/update-channel.default` with `trunk` does the same for a new install) and every install made before channels existed |

The channel is read from `TASKDESK_UPDATE_CHANNEL`, else the channel file (`~/.taskdesk/update-channel` on a Mac, `/etc/taskdesk/update-channel` on a server). The first update writes that file, so a later change of the repository does not switch an install. Neither channel goes back to an older commit: an install that moves from `trunk` to `stable` stays on its commit until a release is newer. The logic is in `scripts/update-channel.sh`, tested in `scripts/update-channel.test.mjs`.

## A release

1. On a branch: update `version` in `package.json` (and `ios/project.yml` if needed), move "Unreleased" in `CHANGELOG.md` to a new section `## X.Y.Z (date)`.
2. Squash-merge it, then tag the merge commit on `master`: `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. Create the GitHub release from the tag with the CHANGELOG section as its notes.

## The Windows and Linux apps

The Windows and Linux desktop apps have releases of its own, made by CI without a person: `.github/workflows/desktop-release.yml`
publishes `desktop-v<major.minor of package.json>.<run number>` whenever the app changed on `master` (electron/, the
icons, the build script, the Electron version), never marked "Latest" (that stays the service's `vX.Y.Z`), and puts
the newest installer and Linux AppImage on the release `desktop` too. The installed Windows apps and the AppImages update from these releases (SETUP.md 6b2).
The `desktop-v…` tags are not `v…` tags, so the update channels above never see them.

## Keeping private data out

Everything pushed here is public at once, also branch names, commit messages and pull request texts, and a public history cannot be taken back. So private material never goes into git: the maintainers' own settings, hosts, keys and notes stay on their machines (the server's env file, `~/.config/taskdesk/`, the kit's key store). The guards, from the first to the last:

1. **The maintainer's checkout:** `pnpm install` sets the git hooks (`.githooks/`): the private-data scanner (`kit/lib/privatescan.mjs`: generic rules plus the hashed denylist in `~/.config/taskdesk/private-denylist.txt`) checks every staged diff, commit message and pushed branch name, and `pre-push` refuses history that is not this repository's (a branch from another clone would publish its whole history). Agents get the same checks as Claude hooks (team profile: `private-scan`, `block-ai-attribution`).
2. **GitHub:** secret scanning with push protection refuses a pushed key.
3. **CI on every pull request:** "Secret scan" (gitleaks over the history of the pull request) and "Private data scan" (the whole tree with `"tree": "block"`, plus the hashed denylist from the `PRIVATE_DENYLIST` secret; forks run without it). Both are required checks, together with "Typecheck, test, build" and "Server mode (Linux)".
4. **`master`:** no direct push, also not for admins (branch protection); changes come only through pull requests whose required checks passed.

Something private got pushed anyway: rotate the secret first (it is compromised from the moment it was public), then remove it from the tree with a pull request, and ask GitHub support to purge cached views when it was personal data.

Secrets the workflows need live in the environment `testflight` (deployments from `master` only), never in plain repository variables: workflow logs are public.

## Pull requests

- From the maintainers: a branch of this repository, squash-merged when the required checks pass (`kit/hooks/merge-needs-green.mjs` guards agents' merges). Deploy right after (CLAUDE.md, "Develop").
- From contributors (forks): review the diff, check the DCO sign-off, then squash-merge. Fork pull requests run CI on GitHub's runners without any secret.
- iPhone app: a merge that changes `ios/` starts `.github/workflows/testflight.yml`, which uploads the build to TestFlight.

## Licenses

`pnpm licenses:check` (also in CI) fails on dependencies with a copyleft or unknown license that are not a reviewed exception in `scripts/licenses-check.mjs`. Today's exceptions:

- `@anthropic-ai/claude-agent-sdk`: proprietary (Anthropic's Commercial Terms); each user installs it from npm.
- `@img/sharp-libvips-*`: LGPL-3.0, a dynamically loaded prebuilt binary (through Baileys).
- `libsignal`: **GPL-3.0**, through Baileys (the WhatsApp chat). Each user installs it from npm and Taskdesk ships no binary that contains it, and the owner decided to keep it; the README says so under License.

Baileys is an unofficial WhatsApp client. Using it breaks WhatsApp's terms and a linked number can be banned; [security-model.md](security-model.md) tells users so. The Geist fonts are under the SIL Open Font License (OFL-1.1), which allows bundling them.

## Before the first public release

1. The tree is clean (the scans above), including a review of `kit/` for people's names, company material and hosts.
2. README, SETUP.md and CONTRIBUTING.md work for a stranger: a fresh clone on a Mac without the maintainers' setup installs and runs, and installs on the `stable` channel.
3. The license decision on `libsignal` (above): done, kept and named in the README.
4. `SECURITY.md`'s "Report a vulnerability" button shows on the public repository's Security tab.
