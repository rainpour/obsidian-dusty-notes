# Dusty Notes

Notes you haven't opened in a while gather dust in Obsidian's file explorer. Open one to blow the dust off.

- **Dust builds up.** A note gets a light dusting after 30 days without opening it. It's dustier after 90 days and thick with dust after 180.
- **Opening a note cleans it.** The specks drift off and its name goes back to normal.
- **Rediscover old notes.** The **Open a dusty note** command opens a random dusty one.
- **It works from day one.** Until you've opened a note with the plugin on, its dust counts from when it last changed.

## Settings

- **Dust starts after** sets the days without opening before a note gets dusty. Dust thickens at 3 and 6 times as long.

## Privacy

When each note was last opened stays in the plugin's `data.json` in your vault. Nothing leaves your device.

## Development

```sh
npm test
```

`main.js` is the plugin as Obsidian loads it, with no build step. Link this folder into a vault's `.obsidian/plugins/dusty-notes` to try it.
