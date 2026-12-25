<p align="center">
  <img src="docs/logo.png" alt="GM Coach logo" width="160">
</p>

<h1 align="center">GM Coach</h1>

<p align="center">
  An AI coaching plugin for the Speediance Gym Monster. It plans strength training in Codex, ChatGPT and Claude from your own workout history and current research.
</p>

<p align="center">
  <b>English</b> · <a href="README.pl.md">Polski</a>
</p>

<p align="center">
  <a href="#install-with-one-command"><b>Install with one command (Codex / Claude)</b></a>
</p>

<p align="center">
  <a href="https://github.com/gmcoach-plugin/gmcoach/releases/latest"><img src="https://img.shields.io/github/v/release/gmcoach-plugin/gmcoach?label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-blue" alt="PolyForm Noncommercial license"></a>
  <a href="https://ko-fi.com/gmcoach"><img src="https://img.shields.io/badge/Ko--fi-support-FF5E5B?logo=kofi&logoColor=white" alt="Support on Ko-fi"></a>
</p>

<p align="center">
  <img src="docs/gm-coach-claude-workout.png" alt="GM Coach in Claude showing tomorrow's Gym Monster workout" width="640">
</p>

## Features

### Planning

- **Training plans:** creates Gym Monster programs for strength, timed exercises and cardio, using only exercises and accessories you confirm, with a matching warm-up and stretching.
- **Multi-week cycles:** plans progression and deloads week by week, with dates, and saves the whole cycle after one approval.
- **Smart RM and resistance modes:** uses the Gain Muscle, Stamina and Strength presets and the Standard, Chain and Eccentric modes, or a fixed load suggested from your 1RM.
- **Editing saved workouts:** changes rest, resistance mode, load or exercise order and shows the differences before saving.
- **Calendar:** reads your Speediance calendar and schedules saved workouts on chosen days.
- **Session length:** estimates how long a workout takes and fits the plan to the time you have.

### Analysis and recovery

- **Workout history:** reads completed sessions with sets, loads, heart rate, rowing data and period statistics.
- **Session comparison:** compares two completed sessions set by set.
- **Recovery data:** reads Speediance health reports such as sleep, HRV, fatigue and muscle load, with your permission.

### Personal coaching

- **Training profile:** a short interview records your goals, preferences and limitations locally.
- **Injury-aware plans:** takes reported movement limitations into account.
- **Equipment:** checks your accessories and what each exercise needs, and searches the Gym Monster exercise catalogue.
- **Research-backed decisions:** searches PubMed and links real sources to plan decisions.

### More

- **Official content:** browses official Speediance workouts and programs.
- **Plan sharing and import:** exports a plan or a saved workout to a file, and imports shared plans and workout JSON files. Every imported exercise and dose is checked before anything is saved.
- **Quick test workout:** creates a one-off test session to try an exercise or setting.
- **Multiple accounts:** supports several Speediance profiles on one computer.
- **Template limit:** detects a full template list and suggests unused templates to remove, only with your approval.
- **Diagnostics:** checks the plugin version and the connection to your Speediance account.

### Safety and privacy

- **Safe writes:** shows a full preview of every plan and saves it to your account only after your explicit confirmation.
- **Interrupted saves:** if a save is interrupted, GM Coach checks your account before trying again, which prevents duplicate workouts. A multi-week cycle continues from where it stopped.
- **Local memory:** remembers facts you ask it to keep, such as equipment or preferences, and forgets them when you ask.
- **Local and private:** runs on your computer, and your Speediance password stays in the system password store.

## How it works

GM Coach works through clear steps and shows its progress while it prepares a plan:

<p align="center">
  <img src="docs/gm-coach-plan-steps.png" alt="GM Coach plan-building steps: profile and intake audit, history and calendar, exercises and doses, science review and preview, plan for approval" width="330">
</p>

When the plan is ready, GM Coach shows the full workout, explains its choices and waits for your approval before saving:

<p align="center">
  <img src="docs/gm-coach-plan-approval.png" alt="GM Coach showing a complete Saturday workout with Eccentric mode, ready for approval" width="640">
</p>

## What's new in 1.0.745

### Fixed
- **Ski and row sessions** now save completely. Speediance returned timed sets under a code GM Coach did not know, which stopped the whole save.
- **Machine limits:** no planned weight exceeds the limit of your Gym Monster (100 kg or 120 kg in total, depending on the model). If you need more, progress comes from reps, shorter rest or an extra set.
- **New plan after a finished one:** GM Coach asks what you want to change, also in Codex as a numbered list, refreshes exercises and shows an old/new comparison.
- **Speediance request limit:** fewer requests, one shared pause per account, and saving that resumes where it stopped without duplicates.
- Fat-loss plans are no longer refused for "no progression", and plans are shortened to fit your time limit instead of being rejected.

### New
- **Pain does not block the plan.** Painful moves are replaced with others for the same muscle, with a lighter, pain-free option as the last resort. Serious symptoms still point to a doctor first.
- **Circuits** that mix loaded and bodyweight stations without changing equipment, pulley height or bench.
- **Calibration session** for lifts without a known 1RM, a **lighter day** when you are tired, and a short **week summary**.
- Isolation progress, forearm work and rotation of exercises you add are now the default.

## What's new in 1.0.744

- **Backup before deletion:** before a saved workout or a calendar date is removed, GM Coach stores a local copy with the workout and its dates and can restore it later. If the copy cannot be made, nothing is deleted.
- **Correction after a workout:** compares what you planned with what you did and proposes a weight and repetition change for the next session.
- **Missed workout:** finds a skipped session and proposes moving, merging or skipping it.
- **Quick exercise swap:** replace one exercise for a single day, for the whole workout or for the whole plan. The preview says which dates are affected.
- **Changing only the rest time** of an exercise with a drop set works again and leaves the weights alone.
- **Fixes:** repetition exercises are no longer saved as timed ones, an added set before a drop set gets a normal rest, the preview shows different rests set by set, and local free space is checked before a long save.
- **Since 1.0.736:** exercises rotate between blocks by default, a saved plan can be replaced safely, long plans save completely, and rowing and skiing plans work on accounts with many templates.

Full list of changes: [releases](https://github.com/gmcoach-plugin/gmcoach/releases).

## What's new in 1.0.736

- **Interrupted cycle write can be finished:** if saving a multi-week cycle stops partway, it can be resumed without a false "cycle prescription changed" error.
- **Whole cycle in one or two steps** (`gm_coach_build_cycle`) with automatic fixes, warm-up, stretching and deload taken from your previous plan.
- **Progression and continuity:** progression between blocks is checked for realism, and doses, %1RM and exercises continue from your previous plan.
- **Weighted warm-up ramp** calculated from your working load, always lighter than the work.
- **Calendar conflicts** are found in the preview, with clear options (another start date or deleting conflicting templates after your approval).
- **Full plan in tables before consent** to save.
- **New skills:** posture correction and nutrition; local body measurements and a progress report.
- **Readable template names** in Polish or English and a Speediance-based session time estimate.

## What's new in 1.0.694

- **Fixed** the "researchCategories is not iterable" error when planning multiple weeks.
- **Training details unavailable:** when Speediance rejects the training details, the plan is still created from the summaries and GM Coach clearly says so.

## What's new in 1.0.693

- **Drop sets are now saved in the plan:** a drop set is written as consecutive sets of the same exercise with a lower %1RM or kg and the shortest rest (for example 70% → 65% → 55%), and is labelled "Drop set" in the preview.
- **Rules:** drop sets are used only for hypertrophy, at most one per workout, and you can turn them off.
- **Saved plans:** reading a saved plan now shows the % and the kg for every set.
## What's new in 1.0.692

- **One-command install** in Codex and Claude (see [Install with one command](#install-with-one-command)).
- **%1RM in Smart RM:** the percentage is chosen automatically for your goal, shown on every set, can differ between sets of one exercise, and is kept in import and export.
- **Warm-ups:** Smart RM is used for warm-ups from 50% 1RM; lighter warm-ups use Customize.
- **Techniques:** warm-up with weight, supersets and drop sets are added only when they help your goal or your time.
- **Health data:** GM Coach asks once whether to use your Speediance health data, and the health report is improved (body measurements, sleep with stages, night heart rate, biological age).
- **Resistance modes:** a hint for choosing Eccentric and Chain modes.
- **Faster plan creation.**
- **Updaters:** a small package updates the plugin without downloading everything again.

## How progression works

GM Coach plans progression from your own history, week by week, and checks it against research before anything is saved.

- **Week to week:** each week can change reps, sets, load or %1RM. The plan shows every change and compares each week with the previous working week.
- **RIR (reps in reserve):** the planned number of reps you should leave in the tank, from 0 to 5. It is set separately from the reps and is not used for timed sets.
- **Automatic %1RM in Smart RM:** the percentage comes from reps plus RIR (for example 10 reps at RIR 2 gives 70%) and is kept inside the preset range: Gain Muscle 50–90%, Stamina 50–70%, Strength 50–90%. You can set a different percentage for a set, with a short reason.
- **Deload:** a deload week must reduce the planned dose compared with a working week, and its automatic %1RM is never higher than the baseline week's. Its timing is chosen for you individually, not fixed to a calendar.
- **Your history:** loads and sets come from your completed sessions, read only with your permission. Without history, GM Coach asks instead of guessing.
- **Health data (optional):** GM Coach asks once per conversation whether to use your Speediance health data. If you decline, it plans from your history and your own feedback.
- **Science check:** every real plan goes through a research check before saving, unless you turn it off for that plan.

## Supported apps

| App | Platform | Installation guide |
|---|---|---|
| Codex (optionally ChatGPT through a secure tunnel) | Windows; macOS and Linux experimental | [English](installer/codex/README-INSTALL-EN.md) · [Polski](installer/codex/README-INSTALACJA.md) |
| Claude (desktop app and Claude Code) | Windows; macOS and Linux experimental | [English](installer/claude/README-CLAUDE-EN.md) · [Polski](installer/claude/README-CLAUDE.md) |

## Install with one command

Requires [Node.js 24](https://nodejs.org/). Run the commands for your app, then open a new chat.

**Codex**

```
codex plugin marketplace add gmcoach-plugin/gmcoach
codex plugin add gm-coach@gm-coach
```

**Claude**

```
claude plugin marketplace add gmcoach-plugin/gmcoach
claude plugin install gm-coach@gm-coach
```

On first start GM Coach downloads its helper files (checked with SHA-256) into a per-user folder. No tunnel is needed; a tunnel is only used for ChatGPT.
## Quick start

1. Download the installer for your app from the [latest release](https://github.com/gmcoach-plugin/gmcoach/releases/latest).
2. Optionally, compare the file's SHA-256 checksum with the one shown in the release.
3. Extract the whole archive and run `START-WINDOWS.cmd` (Codex) or `START-CLAUDE-WINDOWS.cmd` (Claude).
4. Open a new chat and write: *"GM Coach, help me connect my Speediance account."*

You need a Speediance account and a Gym Monster. See the installation guide for macOS, Linux, updates and uninstalling.

**Tested devices:** Tested on GM1 and GM2. GM3: experimental, not yet tested.

## Updating

Use the updater for your app: [Codex](installer/updater/codex/README-UPDATE-EN.md) · [Claude](installer/updater/claude/README-CLAUDE-UPDATE-EN.md) (all files are in [installer/updater](installer/updater)). The updater is a small package and does not download everything again. Tested on Windows; macOS and Linux are experimental.

## Manual installation (advanced)

Prefer to install GM Coach as a plain plugin without the installer? See [manual installation](plugin/INSTALL.md).

## Privacy and security

- Your Speediance password is stored only in your operating system's credential store (Windows Credential Manager, macOS Keychain or Linux Secret Service). Never share it in a chat.
- The plugin reads your history and changes your account only after you allow it in the conversation.
- Any dependencies the installers download come from official sources and are verified with checksums.

## Reporting bugs and requesting features

Use [GitHub Issues](https://github.com/gmcoach-plugin/gmcoach/issues/new/choose). Include the plugin version from the local diagnostics, and do not post passwords, e-mail addresses, tokens or keys.

## Support the project

GM Coach is free. If it helps your training, you can [support it on Ko-fi](https://ko-fi.com/gmcoach).

## License

Free for personal, hobby, educational and research use under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use requires the author's permission — open an issue to ask. Portions derived from third-party MIT-licensed projects remain under their original licenses (see [plugin/THIRD_PARTY_NOTICES.md](plugin/THIRD_PARTY_NOTICES.md)). Versions released before this change remain available under MIT.

## Disclaimer

GM Coach is an independent project and is not affiliated with, endorsed by or sponsored by Speediance. Gym Monster and Speediance are trademarks of their respective owners. The training suggestions do not replace advice from a qualified coach or medical professional.
