# Chatterbox

A voice notepad that sits in Chrome's side panel. Press record, talk, and your words turn into notes you can edit, right beside the page you're reading.

**[Add it from the Chrome Web Store](https://chromewebstore.google.com/detail/chatterbox/afhipegikdaoiccjknnbhjkhbingihii)**. It's free, with no account.

![Chatterbox in light and dark mode](docs/chatterbox-screenshot.png)

## What It Does

- **One big button.** An empty panel is just "Tap to record", so there's nothing to learn.
- **Notes you can edit while you talk.** Click in and fix a word. Your cursor stays where you put it.
- **Saves as you go.** Close the tab, or Chrome itself, and your notes are still there when you come back.
- **Copy or save** your notes as a text file.
- **Light and dark themes,** a live word count, and a meter that shows the microphone is hearing you.

## Privacy

Your notes stay in your browser. There is no account, no analytics and no server of mine.

Turning speech into text is done by Chrome's own speech service, so Google processes the audio while you record. The full policy is in [PRIVACY.md](PRIVACY.md).

## Running It From The Code

There is no build step.

1. Download this project.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and choose the `mic-transcribe-app` folder.

## How It's Built

Plain HTML, CSS and JavaScript, with no libraries. It asks Chrome for two permissions: the side panel, and storage for your notes and theme.

Most of the work is in the small things: keeping the cursor still while new words arrive, showing unfinished words faintly behind the text until Chrome is sure of them, and starting again by itself when speech recognition stops on its own.

## Credits

The store pictures were made with [UI Thumbnail Studio](https://github.com/couriard/ui-thumbnail-studio), another of my tools.

If Chatterbox is useful, you can [buy me a coffee](https://www.buymeacoffee.com/couriard).

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE). You can use, change and share this for free, but you can't sell it or use it to make money. Want to use it commercially? Get in touch through GitHub.
