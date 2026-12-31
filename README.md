<h1><img src="https://raw.githubusercontent.com/Veynode/utm-mcp/main/docs/card.webp" width="100%" alt="UTM virtual machines"></h1>

[![Veynode/utm-mcp MCP server](https://glama.ai/mcp/servers/Veynode/utm-mcp/badges/score.svg)](https://glama.ai/mcp/servers/Veynode/utm-mcp)

An [MCP App](https://modelcontextprotocol.io/extensions/apps/overview) that shows the [UTM](https://mac.getutm.app) virtual machines of your Mac beside a chat. See one, click and type in it, roll it back, and point out to the agent what you mean. The agent can use it too: it makes machines, runs commands, reads the screen and clicks by itself.

The agent's part is [utm-mcp](https://github.com/RossNicholson/utm-mcp) by Ross Nicholson, which this App starts and passes on whole. This App adds the screen for you.

## Install

It needs a Mac, [Node.js](https://nodejs.org) 22 or newer, UTM 5.0.9 or newer, and utm-mcp:

```bash
brew install --cask utm
brew trust rossnicholson/tap
brew install rossnicholson/tap/utm-mcp
```

If something of UTM or utm-mcp is missing, the App says what, and **Ask the agent to set it up** puts the request for it into the chat.

**[Veynode](https://veynode.com)**: Settings, MCP servers, +, and this as the command:

```text
npx -y @veynode/utm-mcp@latest
```

**Claude Code**:

```bash
claude mcp add utm -- npx -y @veynode/utm-mcp@latest
```

The first time macOS asks whether the program may control UTM. If it was refused: System Settings, Privacy & Security, Automation.

Whatever stands after the command is for utm-mcp. `--protect "Work"` keeps a machine from being changed: it can only be looked at then, on the page too. `--read-only` does that for all, and `--vm`, `--allow-tools`, `--deny-tools` and `--max-wait` are in [its README](https://github.com/RossNicholson/utm-mcp#readme). `UTM_MCP` names the program if it is somewhere unusual.

## What it does

- **Machines**: every one that UTM has. One that is off can be started, also so that no change is kept once it is off again: then **Keeps no changes** stands beside its name. Where UTM is not open yet, the App opens it in the background, without a window and without an icon in the Dock. UTM's own window stays hidden, for the screen is on the page: **⋯**, Show UTM's window brings it back. **⋯** also pauses, restarts and shuts down.
- **Screen**: live, as the machine draws it. Click, drag, hover, use the wheel, and type once it has the focus. ⌘ is Ctrl in the machine. In one with macOS it stays ⌘. ⌘ below the screen opens the shortcuts, also those that a browser keeps for itself, such as Ctrl + Alt + Delete, with the keys that the machine's own system has for them. Ctrl + Alt + Esc leaves the machine, for whoever uses the page by the keyboard. A screen larger than the room for it follows the pointer, and a trackpad zooms it with two fingers.
- **Text**: ⌘V pastes what is in the machine's own clipboard. For what you copied on your own device there is **⋯**, Type a text, which types it key by key. A long one can be stopped.
- **On a phone**: a touchpad below the screen. One finger moves the pointer, a tap clicks, two fingers scroll, and a tap with two is the right button. To drag, tap and then hold and move, or hold **Click** and move. Two fingers on the screen zoom, and the view goes with the pointer. The stick scrolls for as long as it is held. ⌘ opens the shortcuts here too, and the row at the foot has the keys that a phone has not: Ctrl, Alt, Shift and Super stay down for the next key or click. **?** says all this there too.
- **On a tablet**: tap, hold for the right button, move one finger to scroll and two to zoom. Hold and then move to drag. **Type** brings up the keyboard. **⋯** changes between this and the touchpad, on a phone too.
- **Snapshots**: take one, and roll back to it. Each says when it was taken, and whether what was open is in it. Some machines have to be off for that, such as Windows with an NVMe disk: the page asks you first, and starts it again afterwards.
- **USB, discs and sharing**, in **⋯**: connect a USB device of the Mac to the machine and give it back, put a disc image into a drive while the machine is off, and share a folder of the Mac, which it has from its next start. On the Mac you choose the file or folder in a window, from a phone you write its path.
- **Size of the machine's screen**, in the menu of the zoom: as large as the room for it on the page, or 1280 × 800, or 1920 × 1080. It needs a live screen, and a system that goes along with it.
- **Screenshot**: it is shown small beside the tools. Add it to the chat, so that the agent can look at it, or save it on the Mac: in Downloads, or in the folder that `UTM_FILES` names. What you do neither with stays in a temporary folder, which macOS clears.
- **Pointer**: choose a text or a place on the screen, and the agent is told which.
- **Pencil**: draw on the screen, and the agent is told where the picture is.

An agent gets `show_vm`, which opens the App, all the tools of utm-mcp, and `act` for a machine with a live screen: many steps in one call (click a text or a place, move, drag, scroll, type, press, wait), and a screenshot of what came of them. `find_elements` and `click_element`, which utm-mcp has for Windows and macOS, work in Linux too: they find buttons, fields and menus by name, also those that show only a picture.

## The live screen

UTM gives no video to other programs, but QEMU, which runs the machine, has two ways to its screen:

- **Linux with a graphics accelerator** (`virtio-gpu-gl`): QEMU draws it with the Mac's graphics chip, into memory that other programs can read. A small program, `native/screen`, makes an H.264 video of that with the Mac's own encoder: about 55 pictures a second, and nothing while nothing changes. The machine keeps its acceleration. No window is needed, and no permission to record the screen. Pointer and keys go to QEMU itself, which connects to this App for them.
- **All others**: by VNC, about thirty changes a second.

So this App adds what is needed to the additional QEMU arguments of a machine when it, or the agent, starts it. One that was started by UTM itself is shown in pictures, and the page offers to start it again with a live screen. Some seconds after the machine is off, its settings are as they were before. That takes this App: when it ends, it does so at once for those that are off, if UTM is open. One that still runs then has them back when the App is used again and sees it off.

- **Any program on this Mac can see and use the machine while it runs.** What it takes is on 127.0.0.1 only, never on the network, but it has no password: the QEMU in UTM is built without that. A machine with something in it that no other program may see is not for this App, or only with `--protect`.
- With VNC the machine has no graphics acceleration meanwhile. QEMU cannot give both.
- In the video the pointer is always an arrow: the machine draws its own beside the picture.
- Machines of Apple's virtualization (macOS, and Linux where it was chosen) have no QEMU. They are shown in pictures, about five a second, and so is one that is protected or that has a system being installed.

## How it works

```
page (sandboxed frame) ── MCP, through the host ──▶ server ── MCP ──▶ utm-mcp ──▶ UTM
        └──────── WebSocket, 127.0.0.1 only ───────▶ server ── osascript ───────▶ UTM
```

- `src/server/`: `tools.ts` has the MCP tools, `utm.ts` talks to utm-mcp, `screens.ts` is the WebSocket, `camera.ts` takes the pictures, `hands.ts` clicks and types, `rfb.ts` speaks VNC, `video.ts` finds the picture in memory and has `native/screen` make a video of it (`bun run build:native` builds that anew), `qemu.ts` brings pointer and keys to QEMU, `smooth.ts` does them on a live screen, `settings.ts` turns that on, `act.ts` has the steps of an agent, `elements.ts` finds controls in Linux with the program `elements.py`, which runs in the guest, `passed.ts` and `folders.ts` help where utm-mcp stops short, `extras.ts` has USB, discs and the shared folder, `follow.ts` has a Linux desktop take another size, `live.ts` lends a machine its live screen, `unseen.ts` keeps UTM's window away, `helper.js` runs in `osascript` and has UTM do it, `codes.ts` knows the keys.
- `src/page/`: the rows around the screen are [shadcn/ui](https://ui.shadcn.com) in React, in `view/`, and `store.ts` has what they show. The screen itself is plain TypeScript: `main.ts` puts it together, `device.ts` has the size, `screen.ts` the pictures, which `painter.ts` draws, `update.ts` reads what VNC sends, `near.ts` and `far.ts` the two ways to the server, `input.ts` pointer and fingers on the screen, `pad.ts` the touchpad of a phone, `gestures.ts` what fingers mean there, `hand.ts` tells the machine of both, `shortcuts.ts` has the shortcuts of each system, `marks.ts` choosing and drawing.
- `src/messages.ts`: what the two say to each other.

A live screen sends what has changed, and nothing while nothing does. Any other is a row of screenshots: one after the other while it is used, up to three a second a few moments later, one a second after half a minute, none while nobody looks. A page that is slow gets the newest and not those in between.

The WebSocket takes a page only with a ticket that it got through its host, and each ticket once: any other page in a browser could reach the port too. On a phone or another computer the page cannot reach it, and the host carries the same with two tools that no agent sees, `hear` and `say`. Where that way is slow it uses less data: about ten changes a second once nobody has done anything for a second, and two or three after five seconds. Where it is fast that begins after a minute. In pictures there is one each three seconds after half a minute.

## Limits

- There is no sound, and of a machine with several displays only the first is shown.
- The live screen has no password. It is on this Mac only, and any program on it can see and use a machine that runs with it, or, where pointer and keys go to QEMU, come there before QEMU does and get what you type.
- UTM lets no other program change a disc while the machine runs, take one out, or say which USB devices were connected in its own window. Show UTM's window is for that.
- A live screen is for apps, not for games. By VNC a photo that moves takes up to 1.5 MB a second. A video on a phone has up to thirty pictures a second.
- In pictures UTM can click and press keys, and nothing else. Dragging and the wheel work in Windows and macOS only, through utm-mcp, and take a second or two each. Elsewhere scrolling presses Page Up and Page Down, which a terminal may take for something else. There is no hovering.
- Typing is as on a US keyboard, about ten letters a second, and fifty or more on a live screen. If the machine has another layout, what a phone writes comes out differently. Other scripts can be written in Windows only.
- Finding controls by name in Linux needs a desktop with accessibility, as Ubuntu, Debian and Fedora have it, and Python. It turns that on where it is off. An app may tell nothing of some of its parts, such as the files in Xfce's file manager. In Wayland, and in apps of GTK 4, a control does not tell where it is, and is pressed without the mouse. Tried with Xfce on X11, with apps of GTK 3 and 4 and Qt 5 and with Firefox. Not yet tried: Wayland.
- A machine with a graphics accelerator can take a snapshot only while it is off, also with a live screen. That is QEMU's.
- Tried with Ubuntu 24.04 and Xfce, on a Mac with Apple silicon, and the page in the simulator of an iPhone. Windows and macOS machines have been used too, mostly by agents, and have been tried less. Not yet tried: other sizes of the screen, and the page on a real phone.

## Development

```bash
bun install
bun run check   # the types, the lint, the tests and the format
bun src/main.ts # the server, as it is in src
```

A release is a tag with the version of `package.json`:

```bash
npm version minor && git push --follow-tags
```

[release.yml](.github/workflows/release.yml) then checks and packs it, installs and starts what it has packed, and gives it to npm, to GitHub's releases and to the MCP Registry.

## Who makes it

It comes from [Veynode](https://veynode.com), a free and open-source app ([source](https://github.com/Veynode/veynode)) for coding agents on all your computers, which shows [MCP Apps](https://veynode.com/mcp-apps) beside a chat, also on a phone.

## Licence

[MIT](LICENSE). utm-mcp is a program of its own, under the MIT licence too, and is not part of this package. This is not made or endorsed by UTM or by Ross Nicholson.
