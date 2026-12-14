# Hearth

A small desktop browser that keeps your data on your computer and asks before doing anything.

**Status: early version (0.1). Fine for trying out, not yet a safe choice as your only browser.** See the limits below.

## What it does

- No account, no telemetry, no AI features, no ads of its own, no sponsored links
- Never asks to be your default browser
- No search engine preselected: nothing is searched until you pick one
- Ad and tracker blocking is off until you turn it on
- Camera, microphone, location, notifications and clipboard reading are blocked unless you allow them
- History, bookmarks and settings are plain JSON files on your computer
- Private tabs, tabs, bookmarks, history, find in page, zoom, downloads
- Sends the Global Privacy Control signal; addresses you type default to HTTPS

## Passwords

Logins are encrypted on your computer (scrypt and AES-256-GCM) with a master password that is never stored.
If you forget it, the logins cannot be recovered. The vault locks after 10 minutes without use.
Hearth fills a login only when you press Fill, and only on the exact site it was saved for.
It does not yet offer to save passwords as you log in; add them by hand or import them.
This code has not had an independent security review.

## Moving your data

In Settings you can import and export bookmarks (HTML) and passwords (CSV), and export history (CSV).
Cookies, extensions, open tabs and other browsers' history are not imported.

## When it uses the network

- When you open a page, search, or download something (the sites involved see your IP address, as with any browser)
- When you turn on ad blocking or press "Update filter lists" (downloads from easylist.to)

The underlying Chromium engine may also use your system's DNS, proxy and certificate services.

## Limits, honestly

- Built on [Electron](https://www.electronjs.org/), so the engine is Chromium
- **No phishing or malware warnings** (no Safe Browsing)
- **No automatic updates.** Engine security fixes arrive only when you install a newer Hearth build
- No browser extensions, no sync
- **Google sign-in does not work**: Google rejects it in apps built this way
- No DRM, so services such as Netflix will not play
- No spell checking
- Ad blocking is weaker than uBlock Origin
- Pop-ups open as tabs; there is no separate pop-up blocker yet

## Install on Windows

Download the installer from [Releases](https://github.com/Valoh65/hearth-browser/releases). It is an early test version, unsigned, and does not update itself.

## Run it

You need [Node.js](https://nodejs.org/) 22 or newer.

```
npm install
npm start
```

## Build an installer

```
npm run dist
```

The result is in `dist/`. Builds are unsigned, so Windows and macOS will warn when you open them.

## Where your data is

In the `hearth-data` folder inside the app's user data folder
(`%APPDATA%\Hearth` on Windows, `~/Library/Application Support/Hearth` on macOS, `~/.config/Hearth` on Linux).
Cookies and cache are kept next to it.

## Keeping it safe to use

Update Electron often (`npm install --save-dev electron@latest`), test, and publish a new build.

## License

[MIT with the Commons Clause](LICENSE). You may use, copy, change and share Hearth for free, including at work.
You may **not sell it**, or sell a product or service whose value comes mainly from it, and the copyright
notice must stay with every copy. Because of that restriction this is "source available", not an OSI
open source license.

Filter lists are not included; they have their own licenses from the [EasyList](https://easylist.to/) authors.
The blocking library [@ghostery/adblocker](https://github.com/ghostery/adblocker) is MPL-2.0.
