# Dusty Notes

Notes you haven't opened in a while gather dust in Obsidian's file explorer. Open one to blow the dust off.

![Clicking three dusty notes blows the dust off their names and shows dust on each page until typing lifts it](docs/dusty-notes.gif)

- **Dust builds up.** A note gets a light dusting after 30 days without opening it. It's dustier after 90 days and thick with dust after 180.
- **Opening a note cleans it.** The specks drift off and its name goes back to normal.
- **Forgotten folders.** A folder gathers dust once every note in it is dusty. Open any of its notes to clean it.
- **Dust on the page.** A note that hasn't changed or been reviewed in 3 times the days before dust starts shows dust over the top of its text. It's the same for everyone who opens it. Typing lifts it away.
- **Rediscover old notes.** **Open a dusty note** opens a random one and **List dusty notes** lists them all.
- **It works from day one.** Until you've opened a note with the plugin on, its dust counts from when it last changed.

## For docs

A team can see which docs are out of date. Docs gather dust by when they last changed or were reviewed, not opened.

- **Rules per folder.** For example, `Docs/` gathers dust 90 days after a doc changed, and your own notes 30 days after you opened them. The deepest folder's rule wins.
- **An out-of-date doc says so.** A note counted by when it changed shows dust on its page as soon as it's dusty in the file explorer, so whoever opens it sees it's out of date.
- **Mark as reviewed.** A command and the file menu set `reviewed: 2026-12-07` in a note's properties, which clears its dust. A doc can be right without being edited.
- **Dates in properties count.** `reviewed`, `updated` and `modified` all count as touching a note, so it works with plugins that keep a `modified` date.
- **Never dusty.** Give a note `dust: never` to keep it clean, like a glossary.
- **List dusty notes.** A command lists them, the dustiest first, with the days since each was touched and its `owner`.
- **Git history.** Cloning or pulling with Git sets every file's modified date to that moment. With **Use Git history** on, notes count from their last commit. It's desktop only.

## Settings

- **Dust starts after** sets the days before a note gets dusty. Dust thickens at 3 and 6 times as long.
- **Count from when a note was** opened or changed or reviewed.
- **Folders** each have their own rule.
- **Dates**, **Reviewed** and **Owner** name the properties the plugin reads and writes.
- **Dust at the top of notes** shows dust above the text of a note that hasn't changed in a long while.
- **Use Git history** counts notes from their last commit.

## Privacy

When each note was last opened stays in the plugin's `data.json` in your vault. Nothing leaves your device. Git history is read with your own `git`.

## Development

```sh
npm test
```

`main.js` is the plugin as Obsidian loads it, with no build step. Link this folder into a vault's `.obsidian/plugins/dusty-notes` to try it.

The GIF above is recorded with `npm run gif notes` in [Dusty](https://github.com/rainpour/obsidian-dusty) from this folder beside it.
