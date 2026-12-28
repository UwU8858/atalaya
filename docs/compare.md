# Compare: is that repository worth it?

The [critical-thinking](https://github.com/UwU8858/critical-thinking-claude) plugin looks for an existing skill or plugin
before you build something, and can offer to test what it found against plain Claude. Atalaya shows that offer and the
result. It needs critical-thinking 0.3.0 or newer; the reputation below needs 0.4.

![Compare: one column per option, Claude alone first, with the rows lined up](images/atalaya-compare.png)

<img src="images/atalaya-compare-phone.png" alt="Compare on a phone in dark theme: one column at a time, with buttons to move between them" width="30%">

## What is an offer, and who makes it?

An **offer** is a proposal written by the critical-thinking plugin, not by you and not by Atalaya: while you work, the plugin
may find a repository or skill that looks useful for what you are doing and writes down "I could test these against plain
Claude, for about this much". Atalaya only reads those proposals and shows them. Nothing exists until the plugin writes
one, and nothing runs until you say yes.

## The flow, in three steps

1. **An offer shows up** as a number on the Compare button (the main page stays about terminals). Open Compare and the offer
   waiting for a yes is the first thing there: "Found 2 repositories for this. See the difference? ≈ $4.20", with
   **Compare** and **Dismiss**. An offer without a task is named "Offer in <project> · <time>".
2. **You confirm.** A dialog shows the estimated cost, who will be tried, how much each one can be trusted and the
   safety-scan risk of each, and warns that code written by other people will run on this computer. Only its button starts
   anything. **This is the only thing in Atalaya that spends money.** It runs
   `python3 <plugin>/scripts/offer.py run <id> --yes` (no shell, one at a time, with a time limit) and follows its progress live.
3. **You read the result**: one column per option, Claude alone first, with the rows lined up so you read from side to side.

![The confirmation dialog: cost, options with their reputation, and the warning](images/atalaya-confirm.png)

## Reputation

Every option shows what is known about its repository, so you are not offered something unknown or unstable:

`Established · ★ 1.2k · updated 2 weeks ago · MIT`

It appears on the offer card, in the confirmation dialog and in the head of each result column. The label is a word, never
only a colour:

| Label | Meaning |
| --- | --- |
| Official | Anthropic's own marketplace or organisation |
| Established | 100 stars or more, pushed within 12 months, not archived, licensed |
| Emerging | 20 to 99 stars and pushed within 12 months |
| Unknown | fewer than 20 stars, no data, or idle for 12 to 18 months |
| Stale | archived, or no push for more than 18 months |

An *Installed* tag means it is already on your machine. The dialog also says the minimum the plugin offers at (by default
Emerging) and lists what was left out and why. All of it comes from the plugin's files and is checked against limits
before it is shown (stars are a whole number from 0 to 10 million, dates must be real, the licence must look like an SPDX
id); anything that does not fit is dropped. Offers from an older plugin have none of it and draw nothing.

### An offer without a task

The plugin may keep the text of your request out of its log (it still knows it). Atalaya does not need it: an offer
without a task is named by its **project and the date and time it was made**, and the confirmation dialog says the
project, the date, how many candidates and the estimated cost, never an empty "Task:". Two offers that would read the same
get their date added in the selector.

## The result

- What each option made: for a design task the page itself, for a code task the diff and a table of tests.
- How many tries worked, and time and cost per try against Claude alone ("+23 % slower").
- A verdict in plain words. "Best here" only appears on a clear improvement; otherwise "Most passes" or nothing. A sentence on
  top says honestly what the numbers can and cannot prove.
- The safety scan, and **Adopt**, which shows the lines to install it, to copy. **Atalaya never installs anything.**
- A selector moves every column between tries ("try 2 of 5"). On a phone the columns swipe, with previous and next buttons.

## Versions of the plugin's files

Every file the plugin writes has a `schema_version` (today 1). Atalaya reads files up to the version it knows
(`PLUGIN_SCHEMA` in `src/compare/store.ts`) and says "newer" for anything above it. **Adding a field, or making a
field optional or absent (like `task`), does not raise the version**: only a change that breaks how an old reader
understands the file does. Atalaya ignores fields it does not know and tolerates the missing ones.

## Options

```sh
npm start -- --ct-dir /path/to/critical-thinking-claude   # default: the plugin installed in ~/.claude/plugins
npm start -- --compare-budget-per-run 0.5                 # each run stops at $0.50 (default 0.25)
```

The cap is shown in the confirmation ("Each run stops at $0.25") and handed to the plugin as `--budget-per-run`, which needs
critical-thinking 0.3.1 or later. With an older plugin runs still work, without a cap, and the dialog says so.

Data is read from `$CT_JOURNAL_DIR` or `~/.critical-thinking`. Without the plugin the card says how to install it. Only the
plugin from the `critical-thinking-claude` marketplace, added from `UwU8858/critical-thinking-claude`, is ever run (a
marketplace with the same name added from another place is refused, and the terminal says so).

## The demo never spends

With `--demo`, `$CT_JOURNAL_DIR`, `$CT_CLAUDE_BIN` and `--ct-dir` are ignored (and `--ct-dir` with `--demo` is an error): the demo
uses invented data in a private temporary folder and "running" its offer only pretends. The pages that candidates made are
shown in a frame with no scripts and no access to Atalaya: see the [threat model](threat-model.md).
